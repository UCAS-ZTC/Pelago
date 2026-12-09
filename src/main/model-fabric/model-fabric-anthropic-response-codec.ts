// Anthropic Messages response <-> canonical IR codec and usage/stop-reason mapping.
import {
  emptyIrUsage,
  isJsonRecord,
  isNonNegativeInt,
  type ModelFabricIrResponse,
  type ModelFabricIrStopReason,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import {
  encodePartToAnthropicBlock,
  parseAnthropicContentBlocks
} from './model-fabric-anthropic-request-codec'

export function mapIrStopToAnthropicStop(reason: ModelFabricIrStopReason): string {
  switch (reason) {
    case 'max_tokens':
    case 'incomplete':
      return 'max_tokens'
    case 'tool_use':
      return 'tool_use'
    case 'stop_sequence':
      return 'stop_sequence'
    case 'content_filter':
      return 'refusal'
    case 'end_turn':
      return 'end_turn'
  }
}

export function mapAnthropicStopReason(reason: unknown): ModelFabricIrStopReason {
  switch (reason) {
    case 'max_tokens':
      return 'max_tokens'
    case 'tool_use':
      return 'tool_use'
    case 'stop_sequence':
      return 'stop_sequence'
    case 'refusal':
      return 'content_filter'
    default:
      return 'end_turn'
  }
}

export function extractAnthropicUsage(raw: unknown): ModelFabricIrUsage {
  const usage = emptyIrUsage()
  if (!isJsonRecord(raw)) {
    return usage
  }
  if (isNonNegativeInt(raw.input_tokens)) {
    usage.inputTokens = Math.round(raw.input_tokens)
  }
  if (isNonNegativeInt(raw.output_tokens)) {
    usage.outputTokens = Math.round(raw.output_tokens)
  }
  if (isNonNegativeInt(raw.cache_read_input_tokens)) {
    usage.cacheReadTokens = Math.round(raw.cache_read_input_tokens)
  }
  if (isNonNegativeInt(raw.cache_creation_input_tokens)) {
    usage.cacheCreationTokens = Math.round(raw.cache_creation_input_tokens)
  }
  return usage
}

export function parseAnthropicResponseToIr(body: Record<string, unknown>): ModelFabricIrResponse {
  return {
    id: typeof body.id === 'string' && body.id ? body.id : `msg_${Date.now()}`,
    model: typeof body.model === 'string' ? body.model : '',
    parts: parseAnthropicContentBlocks(body.content),
    stopReason: mapAnthropicStopReason(body.stop_reason),
    usage: extractAnthropicUsage(body.usage)
  }
}

export function encodeIrToAnthropicResponse(ir: ModelFabricIrResponse): Record<string, unknown> {
  const content: Record<string, unknown>[] = []
  for (const part of ir.parts) {
    if (part.kind === 'thinking' && !part.sealed && !part.signedBy) {
      if (part.text.length > 0) {
        content.push({ type: 'thinking', thinking: part.text, signature: '' })
      }
      continue
    }
    const block = encodePartToAnthropicBlock(part)
    if (block) {
      content.push(block)
    }
  }
  return {
    id: ir.id,
    type: 'message',
    role: 'assistant',
    model: ir.model,
    content,
    stop_reason: mapIrStopToAnthropicStop(ir.stopReason),
    stop_sequence: null,
    usage: {
      input_tokens: ir.usage.inputTokens,
      output_tokens: ir.usage.outputTokens,
      ...(ir.usage.cacheReadTokens > 0
        ? { cache_read_input_tokens: ir.usage.cacheReadTokens }
        : {}),
      ...(ir.usage.cacheCreationTokens > 0
        ? { cache_creation_input_tokens: ir.usage.cacheCreationTokens }
        : {})
    }
  }
}
