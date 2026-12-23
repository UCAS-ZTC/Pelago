// CJK-aware token estimation & context-window-proportional budget planner for Pelago Direct.
import type {
  ModelFabricIrMessage,
  ModelFabricIrPart,
  ModelFabricIrTool
} from '../model-fabric/model-fabric-ir-types'

const MIN_IMAGE_TOKENS = 1_000
const MAX_IMAGE_TOKENS = 1_600

export type DirectContextBudget = {
  contextWindowTokens: number
  overheadTokens: number
  reservedOutputTokens: number
  availableInputTokens: number
  replayTokenBudget: number
  liveTurnTokenBudget: number
  replayMaxBytes: number
  liveTurnMaxBytes: number
  perMessageReplayBytes: number
  perToolResultBytes: number
  perToolReplayBytes: number
  digestMaxBytes: number
  maxStandingBytes?: number
}

/**
 * Script-aware token estimate:
 * - CJK / Kana / Hangul / full-width symbols (~1.1 tokens per character)
 * - ASCII / Latin / digits / punctuation (~0.28 tokens per character, ~3.6 chars/token)
 */
export function estimateTextTokens(text: string): number {
  if (!text) {
    return 0
  }
  let cjkCount = 0
  let otherCount = 0
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (
      (code >= 0x2e80 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjkCount += 1
    } else {
      otherCount += 1
    }
  }
  return Math.ceil(cjkCount * 1.1 + otherCount * 0.28)
}

export function estimateIrPartTokens(part: ModelFabricIrPart): number {
  switch (part.kind) {
    case 'text':
    case 'thinking':
      return estimateTextTokens(part.text) + 4
    case 'tool_call':
      return estimateTextTokens(part.argsJson) + Math.ceil(part.name.length * 0.3) + 12
    case 'tool_result': {
      let total = estimateTextTokens(part.text) + 12
      if (part.images?.length) {
        for (const img of part.images) {
          total += estimateIrPartTokens(img)
        }
      }
      return total
    }
    case 'image':
      return part.detail === 'low' ? MIN_IMAGE_TOKENS : MAX_IMAGE_TOKENS
    case 'document':
      return MAX_IMAGE_TOKENS
    default:
      return 16
  }
}

export function estimateIrMessageTokens(msg: ModelFabricIrMessage): number {
  let total = 8
  for (const part of msg.parts) {
    total += estimateIrPartTokens(part)
  }
  return total
}

export function estimatePromptAndToolsTokens(
  systemPrompts: readonly string[],
  tools: readonly ModelFabricIrTool[]
): number {
  let total = 16
  for (const sys of systemPrompts) {
    total += estimateTextTokens(sys) + 6
  }
  for (const tool of tools) {
    const serialized = JSON.stringify({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema
    })
    total += estimateTextTokens(serialized) + 12
  }
  return total
}

/** Computes standing-instruction byte cap before building prompts for small-context models. */
export function resolveStandingInstructionsMaxBytes(
  contextWindowTokens: number
): number | undefined {
  if (!Number.isFinite(contextWindowTokens) || contextWindowTokens <= 0) {
    return undefined
  }
  if (contextWindowTokens <= 8_192) {
    return 3 * 1024
  }
  if (contextWindowTokens <= 16_384) {
    return 6 * 1024
  }
  if (contextWindowTokens <= 32_768) {
    return 12 * 1024
  }
  return undefined
}

/**
 * Scales replay budget, live-turn compaction threshold, per-message cap, and per-tool output cap
 * smoothly across all context window sizes (from 4K local Ollama models up to 1M cloud models).
 */
export function computeDirectContextBudget(input: {
  contextWindowTokens: number
  systemPrompts: readonly string[]
  tools: readonly ModelFabricIrTool[]
}): DirectContextBudget {
  const windowTokens =
    Number.isFinite(input.contextWindowTokens) && input.contextWindowTokens > 0
      ? Math.max(2_048, Math.floor(input.contextWindowTokens))
      : 128_000
  const reservedOutputTokens = Math.min(8_192, Math.max(512, Math.floor(windowTokens * 0.2)))
  const overheadTokens = estimatePromptAndToolsTokens(input.systemPrompts, input.tools)
  const safetyMarginTokens = Math.max(256, Math.floor(windowTokens * 0.08))
  const availableInputTokens = Math.max(
    512,
    windowTokens - reservedOutputTokens - overheadTokens - safetyMarginTokens
  )
  const replayTokenBudget = Math.min(240_000, Math.max(512, Math.floor(availableInputTokens * 0.72)))
  const liveTurnTokenBudget = Math.min(280_000, Math.max(768, Math.floor(availableInputTokens * 0.88)))

  let perMessageReplayBytes: number
  let perToolResultBytes: number
  let digestMaxBytes: number
  if (windowTokens <= 8_192) {
    perMessageReplayBytes = 4 * 1024
    perToolResultBytes = 4 * 1024
    digestMaxBytes = 1_536
  } else if (windowTokens <= 16_384) {
    perMessageReplayBytes = 8 * 1024
    perToolResultBytes = 8 * 1024
    digestMaxBytes = 3 * 1024
  } else if (windowTokens <= 32_768) {
    perMessageReplayBytes = 14 * 1024
    perToolResultBytes = 14 * 1024
    digestMaxBytes = 5 * 1024
  } else if (windowTokens <= 128_000) {
    perMessageReplayBytes = 24 * 1024
    perToolResultBytes = 24 * 1024
    digestMaxBytes = 8 * 1024
  } else {
    perMessageReplayBytes = 48 * 1024
    perToolResultBytes = 40 * 1024
    digestMaxBytes = 12 * 1024
  }
  const perToolReplayBytes = Math.max(1_024, Math.floor(perToolResultBytes * 0.4))
  return {
    contextWindowTokens: windowTokens,
    overheadTokens,
    reservedOutputTokens,
    availableInputTokens,
    replayTokenBudget,
    liveTurnTokenBudget,
    // Keep byte ceilings aligned so ASCII-heavy inputs also stay cleanly bounded.
    replayMaxBytes: Math.max(2 * 1024, Math.min(960 * 1024, replayTokenBudget * 4)),
    liveTurnMaxBytes: Math.max(3 * 1024, Math.min(1_120 * 1024, liveTurnTokenBudget * 4)),
    perMessageReplayBytes,
    perToolResultBytes,
    perToolReplayBytes,
    digestMaxBytes,
    maxStandingBytes: resolveStandingInstructionsMaxBytes(windowTokens)
  }
}
