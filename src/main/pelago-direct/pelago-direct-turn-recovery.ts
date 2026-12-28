// Stream error recovery (unsupported tools, context overflow auto-compaction, multimodal image fallback).
import {
  agentSessionFailureFact,
  type AgentSessionFailureFact
} from '../../shared/agent-session/failures/agent-session-failure'
import type { ModelFabricInProcessStreamResult } from '../model-fabric/model-fabric-inprocess-dispatch'
import type {
  ModelFabricIrMessage,
  ModelFabricIrRequest,
  ModelFabricIrTool
} from '../model-fabric/model-fabric-ir-types'
import { compactDirectContextThreeTier } from './pelago-direct-context-compaction'
import type {
  EconomyCompactionRunner,
  ThreeTierCompactionOptions
} from './pelago-direct-anchored-compaction'
import { estimateIrMessageTokens } from './pelago-direct-context-budget'
import {
  getSessionCalibrationState,
  markCompactionExecuted,
  setSessionCalibrationState
} from './pelago-direct-context-usage'
import {
  isContextWindowOverflowError,
  isUnsupportedToolsError,
  rememberModelToolsUnsupported
} from './pelago-direct-error-recovery'
import { boundUtf8HeadTail, scrubDirectToolText } from './pelago-direct-output-sanitizer'
import {
  isLikelyUnsupportedToolImageError,
  stripAllToolResultImages
} from './pelago-direct-turn-images'
import {
  downgradeIrMessagesForVisionCapability,
  resolveDirectModelSupportsVision
} from './pelago-direct-vision-gate'
import type { PelagoDirectTurnParams } from './pelago-direct-turn-loop-helpers'

const MAX_OVERFLOW_RETRIES = 2
const MAX_RECOVERY_ATTEMPTS = 5
export const CONTEXT_FULL_GUIDANCE_MESSAGE =
  'The conversation exceeded the active model context window even after automatic compaction. Use /clear to start a fresh thread or switch to a larger-context model in Model Routing Center.'

export function buildContextFullFailureFact(message = CONTEXT_FULL_GUIDANCE_MESSAGE): AgentSessionFailureFact {
  return agentSessionFailureFact('contextFull', {
    detail: { text: message, audience: 'person' }
  })
}

export type StreamWithRecoveryOutcome =
  | {
      kind: 'ok'
      stream: ModelFabricInProcessStreamResult
      toolsDisabled: boolean
      pinnedCurrentTurnIndex: number
      narrowedWindowTokens?: number
    }
  | { kind: 'interrupted' }
  | { kind: 'failed'; errorMessage: string; failure?: AgentSessionFailureFact }

/** Shrinks oversized parts proportionally across all messages so total fits `targetTotalTokens`. */
export function shrinkOversizedMessagesToBudget(
  messages: ModelFabricIrMessage[],
  targetTotalTokens: number
): boolean {
  const shrinkable: { msg: ModelFabricIrMessage; idx: number; bytes: number }[] = []
  for (const msg of messages) {
    for (let i = 0; i < msg.parts.length; i += 1) {
      const part = msg.parts[i]!
      if (part.kind === 'text' || part.kind === 'tool_result' || part.kind === 'thinking') {
        const bytes = Buffer.byteLength(part.text, 'utf8')
        if (bytes > 512) {
          shrinkable.push({ msg, idx: i, bytes })
        }
      } else if (part.kind === 'tool_call') {
        const bytes = Buffer.byteLength(part.argsJson, 'utf8')
        if (bytes > 1_024) {
          shrinkable.push({ msg, idx: i, bytes })
        }
      }
    }
  }
  if (shrinkable.length === 0) {
    return false
  }
  const totalBytesCap = Math.max(1_024, Math.floor(targetTotalTokens * 2.2))
  const perPartCap = Math.max(512, Math.floor(totalBytesCap / shrinkable.length))
  let shrunk = false
  for (const item of shrinkable) {
    const part = item.msg.parts[item.idx]!
    const target = Math.min(perPartCap, Math.max(512, Math.floor(item.bytes * 0.5)))
    if (target >= item.bytes) {
      continue
    }
    if (part.kind === 'text' || part.kind === 'tool_result' || part.kind === 'thinking') {
      item.msg.parts[item.idx] = { ...part, text: boundUtf8HeadTail(part.text, target).text }
      shrunk = true
    } else if (part.kind === 'tool_call') {
      item.msg.parts[item.idx] = {
        ...part,
        argsJson: JSON.stringify({ _truncated: true, _bytes: item.bytes })
      }
      shrunk = true
    }
  }
  return shrunk
}

/** Runs one emergency 3-tier compaction step in-place; returns whether token footprint actually decreased. */
export async function applyEmergencyOverflowCompaction(args: {
  sessionId?: string
  modelId?: string
  botId?: string
  allowedTiers?: ThreeTierCompactionOptions['allowedTiers']
  contextWindowTokens?: number
  messages: ModelFabricIrMessage[]
  pinnedCurrentTurnIndex: number
  liveTurnTokenBudget: number
  digestMaxBytes: number
  retryIndex: number
  vaultSecrets?: readonly string[]
  storageRoot?: string
  enableL2EconomyCompaction?: boolean
  economyRunner?: EconomyCompactionRunner | null
  emitNotice?: (text: string, presentation?: 'turn-notice' | 'compaction') => void
}): Promise<{ progressed: boolean; pinnedCurrentTurnIndex: number }> {
  const hadImages = stripAllToolResultImages(args.messages)
  const beforeTokens = args.messages.reduce((sum, m) => sum + estimateIrMessageTokens(m), 0)
  const budgetScale = args.retryIndex <= 1 ? 0.65 : 0.4
  const emergencyTokenLimit = Math.max(
    512,
    Math.min(Math.floor(beforeTokens * 0.55), Math.floor(args.liveTurnTokenBudget * budgetScale))
  )
  const compacted = await compactDirectContextThreeTier(args.messages, {
    sessionId: args.sessionId ?? 'emergency',
    modelId: args.modelId ?? 'unknown',
    ...(args.botId ? { botId: args.botId } : {}),
    allowedTiers: args.allowedTiers,
    contextWindowTokens: args.contextWindowTokens ?? Math.max(2_048, args.liveTurnTokenBudget * 2),
    maxTokens: emergencyTokenLimit,
    digestMaxBytes: Math.min(args.digestMaxBytes, 2_048),
    pinnedCurrentTurnIndex: args.pinnedCurrentTurnIndex,
    vaultSecrets: args.vaultSecrets,
    storageRoot: args.storageRoot,
    persistWatermark: Boolean(args.sessionId),
    archiveToDisk: Boolean(args.sessionId),
    enableL2EconomyCompaction: args.enableL2EconomyCompaction,
    economyRunner: args.economyRunner,
    calibrationState: null
  })
  const afterCompactionTokens = compacted.messages.reduce(
    (sum, m) => sum + estimateIrMessageTokens(m),
    0
  )
  let nextPinned = args.pinnedCurrentTurnIndex
  const compactionShrunk =
    (compacted.compactedMessages > 0 || compacted.trimmedToolResults > 0) &&
    afterCompactionTokens < beforeTokens
  if (compactionShrunk) {
    args.messages.splice(0, args.messages.length, ...compacted.messages)
    nextPinned = compacted.pinnedCurrentTurnIndex
  }
  const currentTokens = compactionShrunk ? afterCompactionTokens : beforeTokens
  const shrunkOversized =
    !compactionShrunk || currentTokens > emergencyTokenLimit
      ? shrinkOversizedMessagesToBudget(args.messages, emergencyTokenLimit)
      : false
  const progressed = compactionShrunk || shrunkOversized || hadImages
  if (progressed) {
    if (args.sessionId) {
      setSessionCalibrationState(
        args.sessionId,
        markCompactionExecuted(getSessionCalibrationState(args.sessionId), args.messages.length)
      )
    }
    args.emitNotice?.(
      compactionShrunk && compacted.compactedMessages > 0
        ? `Context window reached; automatically compacted ${compacted.compactedMessages} earlier message(s) to continue.`
        : 'Context window reached; automatically trimmed older context to continue.',
      'compaction'
    )
  }
  return { progressed, pinnedCurrentTurnIndex: nextPinned }
}

/**
 * Opens an upstream IR stream with bounded automatic recovery for:
 * 1. Chat-only models rejecting native `tools` (switches cleanly to tool-free chat mode).
 * 2. Context-window overflow HTTP 400/413 errors (emergency compaction + retry up to 2x).
 * 3. Non-vision models rejecting tool-result screenshots (strips screenshots + retry).
 * 4. Gateway errors before any reply (short wait + retry up to 2x per turn).
 */
export async function streamDirectWithRecovery(args: {
  params: PelagoDirectTurnParams
  streamMeta: Parameters<PelagoDirectTurnParams['modelFabricService']['streamIr']>[0]
  activeSelection: { providerId: string; modelId: string }
  messages: ModelFabricIrMessage[]
  pinnedCurrentTurnIndex: number
  toolsDisabled: boolean
  contextWindowTokens: number
  liveTurnTokenBudget: number
  digestMaxBytes: number
  secrets: readonly string[]
  getActiveTools: (toolsDisabled: boolean) => readonly ModelFabricIrTool[]
  buildIr: (toolsDisabled: boolean) => ModelFabricIrRequest
  retryGatewayError?: (error: unknown) => Promise<boolean>
  emitNotice?: (text: string, presentation?: 'turn-notice' | 'compaction') => void
}): Promise<StreamWithRecoveryOutcome> {
  let toolsDisabled = args.toolsDisabled
  let pinnedIdx = args.pinnedCurrentTurnIndex
  let overflowRetries = 0
  let strippedImages = false
  let narrowedWindowTokens: number | undefined

  const supportsVision = await resolveDirectModelSupportsVision(
    args.activeSelection,
    args.params.modelFabricService.store,
    args.params.supportsVision
  )
  if (!supportsVision) {
    downgradeIrMessagesForVisionCapability(args.messages, supportsVision)
  }

  for (let attempt = 0; attempt <= MAX_RECOVERY_ATTEMPTS; attempt += 1) {
    try {
      const stream = await args.params.modelFabricService.streamIr(
        args.streamMeta,
        args.buildIr(toolsDisabled)
      )
      return {
        kind: 'ok',
        stream,
        toolsDisabled,
        pinnedCurrentTurnIndex: pinnedIdx,
        ...(narrowedWindowTokens ? { narrowedWindowTokens } : {})
      }
    } catch (error) {
      if (args.params.signal.aborted) {
        return { kind: 'interrupted' }
      }
      const activeTools = args.getActiveTools(toolsDisabled)
      if (!toolsDisabled && activeTools.length > 0 && isUnsupportedToolsError(error)) {
        toolsDisabled = true
        rememberModelToolsUnsupported(args.activeSelection.providerId, args.activeSelection.modelId)
        args.emitNotice?.(
          `Model "${args.activeSelection.modelId}" does not support native tool calling. Automatically switched to plain-chat mode; select a tool-capable model in Model Routing Center when you need file, web, or collaboration tools.`
        )
        continue
      }
      if (isContextWindowOverflowError(error)) {
        if (overflowRetries < MAX_OVERFLOW_RETRIES) {
          overflowRetries += 1
          const economyRunner =
            args.params.economyCompactionRunner !== undefined
              ? args.params.economyCompactionRunner
              : args.params.modelFabricService.completeIrText
                ? undefined
                : null
          const step = await applyEmergencyOverflowCompaction({
            sessionId: args.params.sessionId,
            modelId: args.activeSelection.modelId,
            botId: args.params.botId,
            allowedTiers: args.params.allowedTiers,
            contextWindowTokens: args.contextWindowTokens,
            messages: args.messages,
            pinnedCurrentTurnIndex: pinnedIdx,
            liveTurnTokenBudget: args.liveTurnTokenBudget,
            digestMaxBytes: args.digestMaxBytes,
            retryIndex: overflowRetries,
            vaultSecrets: args.secrets,
            storageRoot: args.params.compactionStorageRoot,
            enableL2EconomyCompaction: args.params.enableL2EconomyCompaction,
            economyRunner,
            emitNotice: args.emitNotice
          })
          pinnedIdx = step.pinnedCurrentTurnIndex
          if (step.progressed) {
            const nextCap = Math.max(
              2_048,
              Math.floor(args.contextWindowTokens * (overflowRetries <= 1 ? 0.7 : 0.5))
            )
            narrowedWindowTokens =
              narrowedWindowTokens !== undefined ? Math.min(narrowedWindowTokens, nextCap) : nextCap
            args.params.onEffectiveWindowNarrowed?.(narrowedWindowTokens)
            continue
          }
        }
        return {
          kind: 'failed',
          errorMessage: CONTEXT_FULL_GUIDANCE_MESSAGE,
          failure: buildContextFullFailureFact()
        }
      }
      if (!strippedImages && isLikelyUnsupportedToolImageError(error) && stripAllToolResultImages(args.messages)) {
        strippedImages = true
        continue
      }
      if (await args.retryGatewayError?.(error)) { continue }
      if (args.params.signal.aborted) { return { kind: 'interrupted' } }
      return {
        kind: 'failed',
        errorMessage: scrubDirectToolText(
          error instanceof Error ? error.message : 'Model Routing Center stream failed.',
          args.secrets
        )
      }
    }
  }
  return {
    kind: 'failed',
    errorMessage: 'Model Routing Center stream failed after recovery retries.'
  }
}
