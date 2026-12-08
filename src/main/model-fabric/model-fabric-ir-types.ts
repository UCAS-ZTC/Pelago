// Hub-and-spoke canonical IR shared by Model Fabric protocol translators (`Anthropic <-> OpenAI Chat`).

/** Uncached input tokens + output tokens + cache tokens (matches `pelago-model-budget.ts`). */
export type ModelFabricIrUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
}

export type ModelFabricIrStopReason = 'end_turn' | 'max_tokens' | 'tool_use' | 'stop_sequence'

export type ModelFabricIrTextPart = { kind: 'text'; text: string }

export type ModelFabricIrImagePart = {
  kind: 'image'
  mediaType: string
  data?: string
  url?: string
  detail?: string
}

export type ModelFabricIrThinkingPart = {
  kind: 'thinking'
  text: string
  signature?: string
  signedBy?: 'anthropic'
  /** Opaque vendor-sealed block (e.g. Anthropic `redacted_thinking`), emitted only to `sealedBy`. */
  sealed?: Record<string, unknown>
  sealedBy?: 'anthropic'
}

export type ModelFabricIrToolCallPart = {
  kind: 'tool_call'
  id: string
  name: string
  argsJson: string
}

export type ModelFabricIrToolResultPart = {
  kind: 'tool_result'
  callId: string
  text: string
  isError: boolean
  images?: ModelFabricIrImagePart[]
}

export type ModelFabricIrPart =
  | ModelFabricIrTextPart
  | ModelFabricIrImagePart
  | ModelFabricIrThinkingPart
  | ModelFabricIrToolCallPart
  | ModelFabricIrToolResultPart

export type ModelFabricIrMessage = {
  role: 'user' | 'assistant'
  parts: ModelFabricIrPart[]
}

export type ModelFabricIrTool = {
  name: string
  description?: string
  inputSchema: Record<string, unknown>
}

export type ModelFabricIrToolChoice =
  | { kind: 'auto' }
  | { kind: 'any' }
  | { kind: 'none' }
  | { kind: 'tool'; name: string }

export type ModelFabricIrRequest = {
  model: string
  system: string[]
  messages: ModelFabricIrMessage[]
  tools: ModelFabricIrTool[]
  toolChoice?: ModelFabricIrToolChoice
  maxTokens?: number
  temperature?: number
  topP?: number
  stopSequences?: string[]
  stream: boolean
  thinkingBudgetTokens?: number
}

export type ModelFabricIrResponse = {
  id: string
  model: string
  parts: ModelFabricIrPart[]
  stopReason: ModelFabricIrStopReason
  usage: ModelFabricIrUsage
}

export function emptyIrUsage(): ModelFabricIrUsage {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
}

export function hasAnyIrUsage(usage: ModelFabricIrUsage): boolean {
  return (
    usage.inputTokens > 0 ||
    usage.outputTokens > 0 ||
    usage.cacheReadTokens > 0 ||
    usage.cacheCreationTokens > 0
  )
}

export function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Merges consecutive same-role turns (handles split parallel `tool_use` turns per Magpie `joinSplitCalls`). */
export function joinSplitAssistantCalls(
  messages: readonly ModelFabricIrMessage[]
): ModelFabricIrMessage[] {
  const out: ModelFabricIrMessage[] = []
  for (const msg of messages) {
    const prev = out.at(-1)
    if (prev && prev.role === msg.role) {
      out[out.length - 1] = { role: prev.role, parts: [...prev.parts, ...msg.parts] }
      continue
    }
    out.push({ role: msg.role, parts: [...msg.parts] })
  }
  return out
}

/** Ensures strict turn alternation, puts `tool_result` first in user turns, and heals orphaned tool pairs. */
export function normalizeIrTurnPairs(
  messages: readonly ModelFabricIrMessage[]
): ModelFabricIrMessage[] {
  const merged = joinSplitAssistantCalls(messages)
  const out: ModelFabricIrMessage[] = []

  for (let i = 0; i < merged.length; i += 1) {
    const msg = merged[i]!
    if (msg.role === 'assistant') {
      out.push({ role: 'assistant', parts: [...msg.parts] })
      const callIds = msg.parts
        .filter((p): p is ModelFabricIrToolCallPart => p.kind === 'tool_call')
        .map((p) => p.id)
      if (callIds.length > 0 && i + 1 < merged.length) {
        const next = merged[i + 1]!
        const answered = new Set(
          next.role === 'user'
            ? next.parts
                .filter((p): p is ModelFabricIrToolResultPart => p.kind === 'tool_result')
                .map((p) => p.callId)
            : []
        )
        const stubs: ModelFabricIrToolResultPart[] = callIds
          .filter((id) => !answered.has(id))
          .map((callId) => ({
            kind: 'tool_result',
            callId,
            text: '[tool execution interrupted]',
            isError: true
          }))
        if (next.role === 'user' && stubs.length > 0) {
          merged[i + 1] = { role: 'user', parts: [...stubs, ...next.parts] }
        }
      }
      continue
    }

    const prev = out.at(-1)
    const validCallIds = new Set(
      prev && prev.role === 'assistant'
        ? prev.parts
            .filter((p): p is ModelFabricIrToolCallPart => p.kind === 'tool_call')
            .map((p) => p.id)
        : []
    )
    const results: ModelFabricIrPart[] = []
    const others: ModelFabricIrPart[] = []
    for (const part of msg.parts) {
      if (part.kind === 'tool_result') {
        if (validCallIds.has(part.callId)) {
          results.push(part)
        }
      } else {
        others.push(part)
      }
    }
    const ordered = [...results, ...others]
    if (ordered.length > 0) {
      out.push({ role: 'user', parts: ordered })
    }
  }
  return out
}

/** Safe JSON-object parser returning `{}` for non-object or malformed tool-call arguments. */
export function parseToolArgsObject(argsJson: string): Record<string, unknown> {
  const trimmed = argsJson.trim()
  if (!trimmed) {
    return {}
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    return isJsonRecord(parsed) ? parsed : { value: parsed }
  } catch {
    return {}
  }
}
