// Usage.inputTokens calibration anchor, cross-family tokenizer reset, and verify->suspended->re-arm anti-thrash.
import type { ModelFabricIrMessage, ModelFabricIrUsage } from '../model-fabric/model-fabric-ir-types'
import {
  isCrossModelFamily,
  MIN_ESTIMATE_FOR_WIRE_RATIO,
  modelTokenizerFamily,
  safeNonNeg,
  safeWireRatio,
  thrashReArmThresholdTokens,
  wireToEstimateRatio
} from './pelago-direct-calibration-math'
import { estimateIrMessageTokens } from './pelago-direct-context-budget'

export {
  isCrossModelFamily,
  modelTokenizerFamily,
  thrashReArmGrowthTokens,
  thrashReArmThresholdTokens,
  wireToEstimateRatio
} from './pelago-direct-calibration-math'

const MAX_CALIBRATION_SESSIONS = 512

export type DirectCompactionThrashPhase = 'idle' | 'verify' | 'suspended'

export type DirectUsageCalibrationState = {
  modelId: string | null
  tokenizerFamily: string
  wireRatio: number
  lastMeasuredTotalInputTokens: number
  lastMeasuredMessageCount: number
  lastEstimatedAtAnchor: number
  thrashPhase: DirectCompactionThrashPhase
  thrashSuspendedAtTokens: number
  compactionCount: number
  updatedAt: number
}

export type DirectCalibratedTokenEstimate = {
  effectiveTokens: number
  heuristicTokens: number
  anchored: boolean
  crossModelFamily: boolean
  wireRatio: number
}

export type DirectCompactionDecisionReason =
  | 'threshold_exceeded'
  | 'below_threshold'
  | 'thrash_suspended'
  | 'thrash_rearmed_growth'
  | 'thrash_rearmed_drop'
  | 'thrash_rearmed_family_switch'
  | 'thrash_rearmed_ceiling'
  | 'post_compaction_verified_ok'

export type DirectCompactionDecision = {
  shouldCompact: boolean
  reason: DirectCompactionDecisionReason
  effectiveTokens: number
  heuristicTokens: number
  usagePercent: number
  crossModelFamily: boolean
  wireRatio: number
  nextState: DirectUsageCalibrationState
}

const sessionCalibrationStates = new Map<string, DirectUsageCalibrationState>()

export function createInitialCalibrationState(now = Date.now()): DirectUsageCalibrationState {
  return {
    modelId: null,
    tokenizerFamily: '',
    wireRatio: 1,
    lastMeasuredTotalInputTokens: 0,
    lastMeasuredMessageCount: 0,
    lastEstimatedAtAnchor: 0,
    thrashPhase: 'idle',
    thrashSuspendedAtTokens: 0,
    compactionCount: 0,
    updatedAt: now
  }
}

/** Records real provider `usage.inputTokens` (+ cache tokens) as calibration anchor. */
export function recordMeasuredUsageCalibration(
  prev: DirectUsageCalibrationState,
  input: {
    modelId: string
    usage: ModelFabricIrUsage
    messageCount: number
    estimatedTotalTokens?: number
    now?: number
  }
): DirectUsageCalibrationState {
  const now = input.now ?? Date.now()
  const measuredTotal =
    safeNonNeg(input.usage.inputTokens) +
    safeNonNeg(input.usage.cacheReadTokens) +
    safeNonNeg(input.usage.cacheCreationTokens)
  if (measuredTotal <= 0) {
    return { ...prev, updatedAt: now }
  }
  const crossModel = isCrossModelFamily(prev.modelId, input.modelId)
  const est = safeNonNeg(input.estimatedTotalTokens)
  const wireRatio =
    est >= MIN_ESTIMATE_FOR_WIRE_RATIO
      ? wireToEstimateRatio(measuredTotal, est)
      : crossModel
        ? 1
        : safeWireRatio(prev.wireRatio)
  const resetSuspended = crossModel && prev.thrashPhase === 'suspended'
  return {
    ...prev,
    modelId: input.modelId,
    tokenizerFamily: modelTokenizerFamily(input.modelId),
    wireRatio,
    lastMeasuredTotalInputTokens: measuredTotal,
    lastMeasuredMessageCount: Math.floor(safeNonNeg(input.messageCount)),
    lastEstimatedAtAnchor: est > 0 ? est : prev.lastEstimatedAtAnchor,
    thrashPhase: resetSuspended ? 'idle' : prev.thrashPhase,
    thrashSuspendedAtTokens: resetSuspended ? 0 : prev.thrashSuspendedAtTokens,
    updatedAt: now
  }
}

/** Clears stale measured wire anchor after in-place L1 tool clearing while keeping `wireRatio`. */
export function invalidateMeasuredAnchorAfterL1Clearing(
  prev: DirectUsageCalibrationState,
  remainingMessageCount: number,
  now = Date.now()
): DirectUsageCalibrationState {
  return {
    ...prev,
    lastMeasuredTotalInputTokens: 0,
    lastMeasuredMessageCount: Math.floor(safeNonNeg(remainingMessageCount)),
    updatedAt: now
  }
}

export function markCompactionExecuted(
  prev: DirectUsageCalibrationState,
  remainingMessageCount: number,
  now = Date.now()
): DirectUsageCalibrationState {
  return {
    ...prev,
    lastMeasuredTotalInputTokens: 0,
    lastMeasuredMessageCount: Math.floor(safeNonNeg(remainingMessageCount)),
    thrashPhase: 'verify',
    thrashSuspendedAtTokens: 0,
    compactionCount: prev.compactionCount + 1,
    updatedAt: now
  }
}

export function estimateCalibratedContextTokens(
  state: DirectUsageCalibrationState,
  input: { modelId: string; messages: readonly ModelFabricIrMessage[]; overheadTokens: number }
): DirectCalibratedTokenEstimate {
  const msgTokens = input.messages.reduce((sum, m) => sum + estimateIrMessageTokens(m), 0)
  const heuristicTokens = Math.round(safeNonNeg(input.overheadTokens)) + msgTokens
  const crossModel = isCrossModelFamily(state.modelId, input.modelId)
  const measuredAnchor = safeNonNeg(state.lastMeasuredTotalInputTokens)
  const anchorMsgCount = Math.floor(safeNonNeg(state.lastMeasuredMessageCount))
  if (measuredAnchor > 0 && input.messages.length >= anchorMsgCount) {
    const appended = input.messages
      .slice(anchorMsgCount)
      .reduce((sum, m) => sum + estimateIrMessageTokens(m), 0)
    const anchoredCount = measuredAnchor + appended
    return {
      effectiveTokens: crossModel ? Math.max(anchoredCount, heuristicTokens) : anchoredCount,
      heuristicTokens,
      anchored: true,
      crossModelFamily: crossModel,
      wireRatio: crossModel ? 1 : safeWireRatio(state.wireRatio)
    }
  }
  const effectiveRatio = crossModel ? 1 : safeWireRatio(state.wireRatio)
  return {
    effectiveTokens: Math.round(heuristicTokens * effectiveRatio),
    heuristicTokens,
    anchored: false,
    crossModelFamily: crossModel,
    wireRatio: effectiveRatio
  }
}

/** Evaluates auto-compaction with `verify -> suspended -> re-arm` anti-thrash state transitions. */
export function decideDirectAutoCompaction(
  state: DirectUsageCalibrationState,
  input: {
    modelId: string
    messages: readonly ModelFabricIrMessage[]
    overheadTokens: number
    contextWindowTokens: number
    thresholdPercent?: number
    now?: number
  }
): DirectCompactionDecision {
  const now = input.now ?? Date.now()
  const rawWindow = safeNonNeg(input.contextWindowTokens)
  const contextWindow = Math.max(1, Math.floor(rawWindow > 0 ? rawWindow : 128_000))
  const rawThresh =
    typeof input.thresholdPercent === 'number' && Number.isFinite(input.thresholdPercent)
      ? input.thresholdPercent
      : 80
  const threshold = Math.max(5, Math.min(95, rawThresh))
  const est = estimateCalibratedContextTokens(state, input)
  const usagePercent = (est.effectiveTokens / contextWindow) * 100
  const exceeds = usagePercent >= threshold
  const baseNext: DirectUsageCalibrationState = { ...state, wireRatio: est.wireRatio, updatedAt: now }
  const idleNext: DirectUsageCalibrationState = {
    ...baseNext,
    thrashPhase: 'idle',
    thrashSuspendedAtTokens: 0
  }
  const reply = (
    shouldCompact: boolean,
    reason: DirectCompactionDecisionReason,
    nextState: DirectUsageCalibrationState
  ): DirectCompactionDecision => ({
    shouldCompact,
    reason,
    effectiveTokens: est.effectiveTokens,
    heuristicTokens: est.heuristicTokens,
    usagePercent,
    crossModelFamily: est.crossModelFamily,
    wireRatio: est.wireRatio,
    nextState
  })

  if (state.thrashPhase === 'verify') {
    const measured = safeNonNeg(state.lastMeasuredTotalInputTokens)
    if (measured > 0) {
      if ((measured / contextWindow) * 100 >= threshold) {
        const verifyReArm = thrashReArmThresholdTokens(contextWindow, measured)
        if (verifyReArm > 0 && est.effectiveTokens >= verifyReArm) {
          return reply(true, 'thrash_rearmed_growth', idleNext)
        }
        return reply(false, 'thrash_suspended', {
          ...baseNext,
          thrashPhase: 'suspended',
          thrashSuspendedAtTokens: measured
        })
      }
      return reply(exceeds, exceeds ? 'threshold_exceeded' : 'post_compaction_verified_ok', idleNext)
    }
    if (exceeds) {
      return reply(false, 'thrash_suspended', {
        ...baseNext,
        thrashPhase: 'suspended',
        thrashSuspendedAtTokens: Math.max(1, est.effectiveTokens)
      })
    }
    return reply(false, 'post_compaction_verified_ok', idleNext)
  }

  if (state.thrashPhase === 'suspended') {
    const suspendedAt = safeNonNeg(state.thrashSuspendedAtTokens)
    const reArmAt = thrashReArmThresholdTokens(contextWindow, suspendedAt)
    if (usagePercent < threshold - 10) {
      return reply(false, 'thrash_rearmed_drop', idleNext)
    }
    if (est.crossModelFamily) {
      return reply(exceeds, 'thrash_rearmed_family_switch', idleNext)
    }
    if (reArmAt > 0 && est.effectiveTokens >= reArmAt) {
      return reply(true, 'thrash_rearmed_growth', idleNext)
    }
    if (suspendedAt <= 0 && usagePercent >= 90 && usagePercent >= threshold + 10) {
      return reply(true, 'thrash_rearmed_ceiling', idleNext)
    }
    return reply(false, 'thrash_suspended', baseNext)
  }

  return reply(exceeds, exceeds ? 'threshold_exceeded' : 'below_threshold', baseNext)
}

export function getSessionCalibrationState(sessionId: string): DirectUsageCalibrationState {
  const existing = sessionCalibrationStates.get(sessionId)
  if (existing) {
    sessionCalibrationStates.delete(sessionId)
    sessionCalibrationStates.set(sessionId, existing)
    return existing
  }
  const initial = createInitialCalibrationState()
  if (sessionCalibrationStates.size >= MAX_CALIBRATION_SESSIONS) {
    const oldest = sessionCalibrationStates.keys().next().value
    if (oldest !== undefined) { sessionCalibrationStates.delete(oldest) }
  }
  sessionCalibrationStates.set(sessionId, initial)
  return initial
}

export function setSessionCalibrationState(
  sessionId: string,
  state: DirectUsageCalibrationState
): void {
  sessionCalibrationStates.delete(sessionId)
  if (sessionCalibrationStates.size >= MAX_CALIBRATION_SESSIONS) {
    const oldest = sessionCalibrationStates.keys().next().value
    if (oldest !== undefined) { sessionCalibrationStates.delete(oldest) }
  }
  sessionCalibrationStates.set(sessionId, state)
}

export function clearSessionCalibrationState(sessionId: string): void {
  sessionCalibrationStates.delete(sessionId)
}

export function resetSessionCalibrationStatesForTests(): void {
  sessionCalibrationStates.clear()
}
