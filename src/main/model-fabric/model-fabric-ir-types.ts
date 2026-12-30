// Hub-and-spoke canonical IR shared by all 4 Model Fabric protocol translators.

/** Uncached input tokens + output tokens + cache tokens (matches `pelago-model-budget.ts`). */
export type ModelFabricIrUsage = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheCreationTokens: number
}

export type ModelFabricIrStopReason =
  | 'end_turn'
  | 'max_tokens'
  | 'tool_use'
  | 'stop_sequence'
  | 'content_filter'
  | 'incomplete'

export type ModelFabricIrReasoningEffort =
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'

export type ModelFabricIrReasoningSummary = 'auto' | 'concise' | 'detailed'

export type ModelFabricIrResponseFormat =
  | { kind: 'text' }
  | { kind: 'json_object' }
  | {
      kind: 'json_schema'
      name?: string
      schema: Record<string, unknown>
      strict?: boolean
      description?: string
    }

export type ModelFabricIrTextPart = {
  kind: 'text'
  text: string
  phase?: 'commentary' | 'final_answer'
  thoughtSignature?: string
}

export type ModelFabricIrImagePart = {
  kind: 'image'
  mediaType: string
  data?: string
  url?: string
  detail?: string
}

export type ModelFabricIrDocumentPart = {
  kind: 'document'
  mediaType: string
  data?: string
  url?: string
  filename?: string
}

export type ModelFabricIrThinkingPart = {
  kind: 'thinking'
  text: string
  summaryText?: string
  itemId?: string
  signature?: string
  signedBy?: 'anthropic' | 'gemini'
  /** Opaque vendor-sealed payload emitted ONLY back to its matching `sealedBy` protocol. */
  sealed?: Record<string, unknown>
  sealedBy?: 'anthropic' | 'openai-responses'
}

export type ModelFabricIrToolCallPart = {
  kind: 'tool_call'
  id: string
  itemId?: string
  name: string
  argsJson: string
  callKind?: 'function' | 'custom' | 'server'
  rawInput?: string
  thoughtSignature?: string
}

export type ModelFabricIrToolResultPart = {
  kind: 'tool_result'
  callId: string
  name?: string
  callKind?: 'function' | 'custom'
  text: string
  isError: boolean
  images?: ModelFabricIrImagePart[]
}

export type ModelFabricIrPart =
  | ModelFabricIrTextPart
  | ModelFabricIrImagePart
  | ModelFabricIrDocumentPart
  | ModelFabricIrThinkingPart
  | ModelFabricIrToolCallPart
  | ModelFabricIrToolResultPart

export type ModelFabricIrMessage = {
  role: 'user' | 'assistant'
  parts: ModelFabricIrPart[]
}

export type ModelFabricIrBuiltinToolKind =
  | 'web_search'
  | 'code_execution'
  | 'url_context'
  | 'image_generation'
  | 'other'

/** The group a tool came in, and its own name there. */
export type ModelFabricToolGroup = { namespace: string; name: string }

export type ModelFabricIrTool = {
  name: string
  group?: ModelFabricToolGroup
  kind?: 'function' | 'custom' | 'builtin'
  description?: string
  inputSchema: Record<string, unknown>
  strict?: boolean
  customFormat?: Record<string, unknown>
  builtinKind?: ModelFabricIrBuiltinToolKind
}

export type ModelFabricIrToolChoice =
  | { kind: 'auto' }
  | { kind: 'any' }
  | { kind: 'none' }
  | { kind: 'tool'; name: string }
  | { kind: 'allowed_tools'; names: string[]; mode: 'auto' | 'any' }

export type ModelFabricIrRequest = {
  model: string
  system: string[]
  developerSystem?: string[]
  messages: ModelFabricIrMessage[]
  tools: ModelFabricIrTool[]
  toolChoice?: ModelFabricIrToolChoice
  maxTokens?: number
  temperature?: number
  topP?: number
  stopSequences?: string[]
  parallelToolCalls?: boolean
  stream: boolean
  thinkingBudgetTokens?: number
  reasoningEffort?: ModelFabricIrReasoningEffort
  reasoningSummary?: ModelFabricIrReasoningSummary
  responseFormat?: ModelFabricIrResponseFormat
  store?: boolean
  previousResponseId?: string
  include?: string[]
  /** Internal hint emitted only to native/compat Ollama endpoints as `options.num_ctx`. */
  ollamaNumCtx?: number
  /** Internal resolved context window hint used to keep default `max_tokens` within small windows. */
  targetContextWindowTokens?: number
}

export type ModelFabricIrResponse = {
  id: string
  model: string
  parts: ModelFabricIrPart[]
  stopReason: ModelFabricIrStopReason
  usage: ModelFabricIrUsage
}

/** Explicit 4xx refusal when a stateful dialect feature cannot be translated cross-protocol. */
export class CrossProtocolUnsupportedError extends Error {
  constructor(
    message: string,
    readonly status = 400
  ) {
    super(message)
    this.name = 'CrossProtocolUnsupportedError'
  }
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
