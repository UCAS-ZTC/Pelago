// OpenAI Chat Completions response <-> canonical IR codec and usage/finish-reason mapping.
import {
  emptyIrUsage,
  isJsonRecord,
  isNonNegativeInt,
  type ModelFabricIrPart,
  type ModelFabricIrResponse,
  type ModelFabricIrStopReason,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'

export function flattenOpenAiContentText(content: unknown): string {
  if (typeof content === 'string') {
    return content
  }
  if (!Array.isArray(content)) {
    return ''
  }
  return content
    .map((part) => (isJsonRecord(part) && typeof part.text === 'string' ? part.text : ''))
    .filter(Boolean)
    .join('\n')
}

export function mapOpenAiFinishReason(reason: unknown): ModelFabricIrStopReason {
  switch (reason) {
    case 'length':
      return 'max_tokens'
    case 'tool_calls':
    case 'function_call':
      return 'tool_use'
    case 'content_filter':
      return 'content_filter'
    default:
      return 'end_turn'
  }
}

export function mapIrStopToOpenAiFinish(reason: ModelFabricIrStopReason): string {
  switch (reason) {
    case 'max_tokens':
    case 'incomplete':
      return 'length'
    case 'tool_use':
      return 'tool_calls'
    case 'content_filter':
      return 'content_filter'
    case 'end_turn':
    case 'stop_sequence':
      return 'stop'
  }
}

export function extractOpenAiUsage(raw: unknown): ModelFabricIrUsage {
  const usage = emptyIrUsage()
  if (!isJsonRecord(raw)) {
    return usage
  }
  const promptTokens = isNonNegativeInt(raw.prompt_tokens)
    ? raw.prompt_tokens
    : isNonNegativeInt(raw.input_tokens)
      ? raw.input_tokens
      : 0
  const completionTokens = isNonNegativeInt(raw.completion_tokens)
    ? raw.completion_tokens
    : isNonNegativeInt(raw.output_tokens)
      ? raw.output_tokens
      : 0
  const details = isJsonRecord(raw.prompt_tokens_details)
    ? raw.prompt_tokens_details
    : isJsonRecord(raw.input_tokens_details)
      ? raw.input_tokens_details
      : null
  const cached = isNonNegativeInt(details?.cached_tokens)
    ? details.cached_tokens
    : isNonNegativeInt(raw.prompt_cache_hit_tokens)
      ? raw.prompt_cache_hit_tokens
      : 0
  const totalPrompt = Math.round(promptTokens)
  const cachedRounded = Math.round(cached)
  // OpenAI `prompt_tokens` includes `cached_tokens`; canonical IR stores uncached input separately.
  usage.inputTokens = Math.max(0, totalPrompt - cachedRounded)
  usage.outputTokens = Math.round(completionTokens)
  usage.cacheReadTokens = cachedRounded
  return usage
}

export function parseOpenAiAssistantParts(msg: Record<string, unknown>): ModelFabricIrPart[] {
  const parts: ModelFabricIrPart[] = []
  const reasoning =
    typeof msg.reasoning_content === 'string'
      ? msg.reasoning_content
      : typeof msg.reasoning === 'string'
        ? msg.reasoning
        : ''
  if (reasoning) {
    parts.push({ kind: 'thinking', text: reasoning })
  }
  const text = flattenOpenAiContentText(msg.content)
  if (text) {
    parts.push({ kind: 'text', text })
  }
  if (Array.isArray(msg.tool_calls)) {
    for (const call of msg.tool_calls) {
      if (!isJsonRecord(call) || !isJsonRecord(call.function)) {
        continue
      }
      const name = typeof call.function.name === 'string' ? call.function.name : ''
      if (!name) {
        continue
      }
      parts.push({
        kind: 'tool_call',
        id: typeof call.id === 'string' && call.id ? call.id : `call_${parts.length}`,
        name,
        argsJson:
          typeof call.function.arguments === 'string'
            ? call.function.arguments
            : isJsonRecord(call.function.arguments)
              ? JSON.stringify(call.function.arguments)
              : '{}'
      })
    }
  }
  return parts
}

export function parseOpenAiChatResponseToIr(body: Record<string, unknown>): ModelFabricIrResponse {
  const choices = Array.isArray(body.choices) ? body.choices : []
  const first = isJsonRecord(choices[0]) ? choices[0] : null
  const msg = first && isJsonRecord(first.message) ? first.message : null
  const parts = msg ? parseOpenAiAssistantParts(msg) : []
  const mapped = mapOpenAiFinishReason(first?.finish_reason)
  const stopReason =
    mapped === 'end_turn' && parts.some((p) => p.kind === 'tool_call') ? 'tool_use' : mapped
  return {
    id: typeof body.id === 'string' && body.id ? body.id : `chatcmpl_${Date.now()}`,
    model: typeof body.model === 'string' ? body.model : '',
    parts,
    stopReason,
    usage: extractOpenAiUsage(body.usage)
  }
}

export function encodeIrToOpenAiChatResponse(ir: ModelFabricIrResponse): Record<string, unknown> {
  const texts: string[] = []
  const thoughts: string[] = []
  const toolCalls: Record<string, unknown>[] = []
  for (const part of ir.parts) {
    if (part.kind === 'text' && part.text) {
      texts.push(part.text)
    } else if (part.kind === 'thinking' && part.text && !part.sealed) {
      thoughts.push(part.text)
    } else if (part.kind === 'tool_call') {
      toolCalls.push({
        id: part.id,
        type: 'function',
        function: { name: part.name, arguments: part.argsJson || '{}' }
      })
    }
  }
  const message: Record<string, unknown> = {
    role: 'assistant',
    content: texts.length > 0 ? texts.join('') : toolCalls.length > 0 ? null : ''
  }
  if (thoughts.length > 0) {
    message.reasoning_content = thoughts.join('')
  }
  if (toolCalls.length > 0) {
    message.tool_calls = toolCalls
  }
  return {
    id: ir.id,
    object: 'chat.completion',
    created: Math.floor(Date.now() / 1000),
    model: ir.model,
    choices: [{ index: 0, message, finish_reason: mapIrStopToOpenAiFinish(ir.stopReason) }],
    usage: {
      prompt_tokens: ir.usage.inputTokens + ir.usage.cacheReadTokens + ir.usage.cacheCreationTokens,
      completion_tokens: ir.usage.outputTokens,
      total_tokens:
        ir.usage.inputTokens +
        ir.usage.cacheReadTokens +
        ir.usage.cacheCreationTokens +
        ir.usage.outputTokens,
      ...(ir.usage.cacheReadTokens > 0
        ? { prompt_tokens_details: { cached_tokens: ir.usage.cacheReadTokens } }
        : {})
    }
  }
}
