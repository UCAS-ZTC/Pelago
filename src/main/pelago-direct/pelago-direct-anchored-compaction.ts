// L2 4-part anchored iterative context compaction + 3-tier (L1 watermark -> L2 economy -> L0 fallback) orchestrator.
import { tryRunHandoffCheckpointViaModelFabric } from '../bots/pelago-model-routing/pelago-model-subrun-http'
import type { ModelFabricIrMessage } from '../model-fabric/model-fabric-ir-types'
import {
  ANCHORED_COMPACTION_SYSTEM_PROMPT,
  ANCHORED_COMPACTION_UPDATE_SYSTEM_PROMPT,
  buildAnchoredCheckpointMessageText,
  buildEmptyThreeTierResult,
  builtinAnchoredL0Fallback,
  formatMessagesForEconomySummary,
  mergeCheckpointAndKeptMessages,
  runCompactionCallWithTimeout,
  splitEvictedAndKeptForAnchored
} from './pelago-direct-anchored-compaction-helpers'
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
  type SessionToolClearingWatermark
} from './pelago-direct-tool-clearing-store'
import {
  decideDirectAutoCompaction,
  markCompactionExecuted,
  type DirectCompactionDecision,
  type DirectUsageCalibrationState
} from './pelago-direct-usage-calibration'

export {
  ANCHORED_CHECKPOINT_PREFIX,
  ANCHORED_COMPACTION_SYSTEM_PROMPT,
  ANCHORED_COMPACTION_UPDATE_SYSTEM_PROMPT
} from './pelago-direct-anchored-compaction-helpers'
export { finalizeSummary } from './pelago-direct-compaction-facts'
export { gapCandidates } from './pelago-direct-compaction-gaps'

const DEFAULT_ECONOMY_TIMEOUT_MS = 12_000
const DEFAULT_GAP_TIMEOUT_MS = 6_000

export type EconomyCompactionRunner = (
  prompt: string,
  signal: AbortSignal,
  meta?: { botId?: string; phase: 'checkpoint' | 'gap' }
) => Promise<{ text: string; modelUsed: string } | null>

export type L0FallbackCompactor = (
  messages: readonly ModelFabricIrMessage[],
  opts: {
    maxTokens?: number
    maxBytes?: number
    digestMaxBytes?: number
    pinnedCurrentTurnIndex?: number
  }
) => {
  messages: ModelFabricIrMessage[]
  compactedMessages: number
  trimmedToolResults: number
  pinnedCurrentTurnIndex: number
}

export type ThreeTierCompactionOptions = {
  sessionId: string
  modelId: string
  botId?: string
  contextWindowTokens: number
  overheadTokens?: number
  thresholdPercent?: number
  maxTokens: number
  maxBytes?: number
  digestMaxBytes?: number
  pinnedCurrentTurnIndex?: number
  keepRecentUnits?: number
  vaultSecrets?: readonly string[]
  storageRoot?: string
  persistWatermark?: boolean
  archiveToDisk?: boolean
  enableL2EconomyCompaction?: boolean
  enableGapVerification?: boolean
  economyTimeoutMs?: number
  gapTimeoutMs?: number
  economyRunner?: EconomyCompactionRunner | null
  calibrationState?: DirectUsageCalibrationState | null
  priorWatermark?: SessionToolClearingWatermark | null
  l0Fallback?: L0FallbackCompactor
  now?: number
}

export type ThreeTierCompactionResult = {
  tierUsed: 'none' | 'L1_watermark' | 'L2_anchored' | 'L0_fallback'
  messages: ModelFabricIrMessage[]
  compactedMessages: number
  trimmedToolResults: number
  pinnedCurrentTurnIndex: number
  checkpointText: string | null
  modelUsed: string | null
  gapPassExecuted: boolean
  archivePaths: string[]
  watermark: SessionToolClearingWatermark | null
  calibrationState: DirectUsageCalibrationState | null
  decision: DirectCompactionDecision | null
}

const defaultEconomyRunner: EconomyCompactionRunner = async (prompt, signal, meta) =>
  tryRunHandoffCheckpointViaModelFabric(prompt, signal, meta?.botId ? { botId: meta.botId } : undefined)

async function runAnchoredL2Step(args: {
  messages: readonly ModelFabricIrMessage[]
  runner: EconomyCompactionRunner
  options: ThreeTierCompactionOptions
  pinnedRaw: number
  secrets: readonly string[]
  l1ArchivePaths: readonly string[]
  l1ClearedCount: number
  watermark: SessionToolClearingWatermark
  calibration: DirectUsageCalibrationState | null
  decision: DirectCompactionDecision | null
  now: number
}): Promise<ThreeTierCompactionResult | null> {
  const { options, runner, secrets, now } = args
  const split = splitEvictedAndKeptForAnchored(
    args.messages,
    options.maxTokens,
    args.pinnedRaw,
    options.keepRecentUnits ?? 2
  )
  if (split.evicted.length === 0) {
    return null
  }
  const evictedText = formatMessagesForEconomySummary(split.evicted, secrets)
  const prompt = split.previousCheckpoint
    ? `${ANCHORED_COMPACTION_UPDATE_SYSTEM_PROMPT}\n\n<previous-checkpoint>\n${split.previousCheckpoint}\n</previous-checkpoint>\n\n<new-turns>\n${evictedText}\n</new-turns>`
    : `${ANCHORED_COMPACTION_SYSTEM_PROMPT}\n\n<conversation>\n${evictedText}\n</conversation>`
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
  return {
    tierUsed: 'L2_anchored',
    messages: merged.messages,
    compactedMessages: split.evicted.length,
    trimmedToolResults: args.l1ClearedCount,
    pinnedCurrentTurnIndex: merged.pinnedCurrentTurnIndex,
    checkpointText,
    modelUsed: primary.modelUsed,
    gapPassExecuted,
    archivePaths: allArchives,
    watermark: args.watermark,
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
  let calibration = options.calibrationState ?? null
  let decision: DirectCompactionDecision | null = null

  if (calibration) {
    decision = decideDirectAutoCompaction(calibration, {
      modelId: options.modelId,
      messages,
      overheadTokens: options.overheadTokens ?? 0,
      contextWindowTokens: options.contextWindowTokens,
      thresholdPercent: options.thresholdPercent,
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

  const l1 = await clearIrToolOutputsWithWatermark(messages, {
    sessionId: options.sessionId,
    targetTokenLimit: options.maxTokens,
    vaultSecrets: secrets,
    storageRoot: options.storageRoot,
    persist: options.persistWatermark,
    archiveToDisk: options.archiveToDisk,
    priorWatermark: options.priorWatermark,
    now
  })
  const afterL1Tokens = l1.messages.reduce((sum, m) => sum + estimateIrMessageTokens(m), 0)
  const archivePaths = l1.archivePath ? [l1.archivePath] : []
  if (afterL1Tokens <= options.maxTokens) {
    return buildEmptyThreeTierResult({
      tierUsed: l1.advanced || l1.appliedExisting ? 'L1_watermark' : 'none',
      messages: l1.messages,
      pinnedCurrentTurnIndex: pinnedRaw,
      trimmedToolResults: l1.clearedCount,
      archivePaths,
      watermark: l1.watermark,
      calibrationState: calibration,
      decision
    })
  }

  const runner =
    options.enableL2EconomyCompaction === false
      ? null
      : options.economyRunner === undefined
        ? defaultEconomyRunner
        : options.economyRunner
  if (runner) {
    const l2 = await runAnchoredL2Step({
      messages: l1.messages,
      runner,
      options,
      pinnedRaw,
      secrets,
      l1ArchivePaths: archivePaths,
      l1ClearedCount: l1.clearedCount,
      watermark: l1.watermark,
      calibration,
      decision,
      now
    })
    if (l2) {
      return l2
    }
  }

  const l0 = (options.l0Fallback ?? builtinAnchoredL0Fallback)(l1.messages, {
    maxTokens: options.maxTokens,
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
