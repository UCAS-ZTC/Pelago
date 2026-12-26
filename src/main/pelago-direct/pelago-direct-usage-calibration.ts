// Usage.inputTokens calibration anchor, cross-family tokenizer reset, and verify->suspended->re-arm anti-thrash.
import type { ModelFabricIrMessage, ModelFabricIrUsage } from '../model-fabric/model-fabric-ir-types'
import { estimateIrMessageTokens } from './pelago-direct-context-budget'

const MAX_WIRE_RATIO = 3
const MIN_ESTIMATE_FOR_WIRE_RATIO = 8_000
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

/** Coarse tokenizer family so cross-family switches (e.g. Gemini -> Claude) re-anchor safely. */
export function modelTokenizerFamily(model: string | null | undefined): string {
  const raw = (model ?? '').trim()
  const idx = raw.lastIndexOf(':')
  const s = (idx !== -1 ? raw.slice(idx + 1) : raw).toLowerCase()
  if (!s) {
    return ''
  }
  for (const fam of ['claude', 'gemini', 'deepseek', 'qwen', 'glm']) {
    if (s.includes(fam)) {
      return fam
    }
  }
  if (s.includes('gpt-') || s.includes('codex') || /^o[134]/.test(s)) {
    return 'openai'
  }
  return ''
}

export function isCrossModelFamily(
  prevModel: string | null | undefined,
  nextModel: string | null | undefined
): boolean {
  const prev = modelTokenizerFamily(prevModel)
  const next = modelTokenizerFamily(nextModel)
  return prev !== '' && next !== '' && prev !== next
}

export function wireToEstimateRatio(measuredTokens: number, estimatedTokens: number): number {
  if (!(measuredTokens > 0) || !(estimatedTokens >= MIN_ESTIMATE_FOR_WIRE_RATIO)) {
    return 1
  }
  const ratio = measuredTokens / estimatedTokens
  return Number.isFinite(ratio) && ratio > 1 ? Math.min(ratio, MAX_WIRE_RATIO) : 1
}

export function thrashReArmGrowthTokens(contextWindow: number): number {
  if (!Number.isFinite(contextWindow) || contextWindow <= 0) {
    return 0
  }
  return Math.min(50_000, Math.max(1, Math.floor(contextWindow * 0.1)))
}

export function thrashReArmThresholdTokens(contextWindow: number, suspendedAtTokens: number): number {
  const growth = thrashReArmGrowthTokens(contextWindow)
  if (growth <= 0 || !Number.isFinite(suspendedAtTokens) || suspendedAtTokens <= 0) {
    return 0
  }
  const minGrowth = Math.max(1, Math.floor(growth * 0.25))
  const ceiling = Math.floor(contextWindow * 0.95)
  return Math.min(suspendedAtTokens + growth, Math.max(suspendedAtTokens + minGrowth, ceiling))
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
    Math.max(0, input.usage.inputTokens) +
    Math.max(0, input.usage.cacheReadTokens) +
    Math.max(0, input.usage.cacheCreationTokens)
  if (measuredTotal <= 0) {
    return { ...prev, updatedAt: now }
  }
  const crossModel = isCrossModelFamily(prev.modelId, input.modelId)
  const est = input.estimatedTotalTokens ?? 0
  const wireRatio =
    est >= MIN_ESTIMATE_FOR_WIRE_RATIO
      ? wireToEstimateRatio(measuredTotal, est)
      : crossModel
        ? 1
        : prev.wireRatio
  const resetSuspended = crossModel && prev.thrashPhase === 'suspended'
  return {
    ...prev,
    modelId: input.modelId,
    tokenizerFamily: modelTokenizerFamily(input.modelId),
    wireRatio,
    lastMeasuredTotalInputTokens: measuredTotal,
    lastMeasuredMessageCount: Math.max(0, input.messageCount),
    lastEstimatedAtAnchor: est > 0 ? est : prev.lastEstimatedAtAnchor,
    thrashPhase: resetSuspended ? 'idle' : prev.thrashPhase,
    thrashSuspendedAtTokens: resetSuspended ? 0 : prev.thrashSuspendedAtTokens,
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
    lastMeasuredMessageCount: Math.max(0, remainingMessageCount),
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
  const heuristicTokens = Math.max(0, Math.round(input.overheadTokens)) + msgTokens
  const crossModel = isCrossModelFamily(state.modelId, input.modelId)
  if (state.lastMeasuredTotalInputTokens > 0 && input.messages.length >= state.lastMeasuredMessageCount) {
    const appended = input.messages
      .slice(state.lastMeasuredMessageCount)
      .reduce((sum, m) => sum + estimateIrMessageTokens(m), 0)
    const anchoredCount = state.lastMeasuredTotalInputTokens + appended
    return {
      effectiveTokens: crossModel ? Math.max(anchoredCount, heuristicTokens) : anchoredCount,
      heuristicTokens,
      anchored: true,
      crossModelFamily: crossModel,
      wireRatio: crossModel ? 1 : state.wireRatio
    }
  }
  const effectiveRatio = crossModel ? 1 : state.wireRatio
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
  const contextWindow = Math.max(1, Math.floor(input.contextWindowTokens))
  const threshold = Math.max(5, Math.min(95, input.thresholdPercent ?? 80))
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

  if (state.thrashPhase === 'verify' && state.lastMeasuredTotalInputTokens > 0) {
    if ((state.lastMeasuredTotalInputTokens / contextWindow) * 100 >= threshold) {
      const verifyReArm = thrashReArmThresholdTokens(contextWindow, state.lastMeasuredTotalInputTokens)
      if (verifyReArm > 0 && est.effectiveTokens >= verifyReArm) {
        return reply(true, 'thrash_rearmed_growth', idleNext)
      }
      return reply(false, 'thrash_suspended', {
        ...baseNext,
        thrashPhase: 'suspended',
        thrashSuspendedAtTokens: state.lastMeasuredTotalInputTokens
      })
    }
    return reply(exceeds, exceeds ? 'threshold_exceeded' : 'post_compaction_verified_ok', idleNext)
  }

  if (state.thrashPhase === 'suspended') {
    const reArmAt = thrashReArmThresholdTokens(contextWindow, state.thrashSuspendedAtTokens)
    if (usagePercent < threshold - 10) {
      return reply(false, 'thrash_rearmed_drop', idleNext)
    }
    if (est.crossModelFamily) {
      return reply(exceeds, 'thrash_rearmed_family_switch', idleNext)
    }
    if (reArmAt > 0 && est.effectiveTokens >= reArmAt) {
      return reply(true, 'thrash_rearmed_growth', idleNext)
    }
    if (state.thrashSuspendedAtTokens <= 0 && usagePercent >= 90 && usagePercent >= threshold + 10) {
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
    if (oldest !== undefined) {
      sessionCalibrationStates.delete(oldest)
    }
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
    if (oldest !== undefined) {
      sessionCalibrationStates.delete(oldest)
    }
  }
  sessionCalibrationStates.set(sessionId, state)
}

export function resetSessionCalibrationStatesForTests(): void {
  sessionCalibrationStates.clear()
}
