// OpenAI Chat Completions request parser (and re-exported encoder) <-> canonical IR.
import {
  isJsonRecord,
  isNonNegativeInt,
  type ModelFabricIrImagePart,
  type ModelFabricIrMessage,
  type ModelFabricIrPart,
  type ModelFabricIrRequest,
  type ModelFabricIrResponseFormat,
  type ModelFabricIrTool,
  type ModelFabricIrToolChoice
} from './model-fabric-ir-types'
import { parseBase64DataUri, parseReasoningEffort } from './model-fabric-ir-normalization'
import {
  flattenOpenAiContentText,
  parseOpenAiAssistantParts
} from './model-fabric-openai-response-codec'

export { encodeIrToOpenAiChatRequest } from './model-fabric-openai-request-encoder'

function parseImageUrlPart(raw: unknown): ModelFabricIrImagePart | null {
  const obj = isJsonRecord(raw) ? raw : null
  const url = typeof raw === 'string' ? raw : typeof obj?.url === 'string' ? obj.url : ''
  if (!url) {
    return null
  }
  const detail = typeof obj?.detail === 'string' ? obj.detail : undefined
  const parsed = parseBase64DataUri(url)
  return parsed
    ? { kind: 'image', ...parsed, ...(detail ? { detail } : {}) }
    : { kind: 'image', mediaType: 'image/*', url, ...(detail ? { detail } : {}) }
}

function parseUserParts(content: unknown): ModelFabricIrPart[] {
  if (typeof content === 'string') {
    return content ? [{ kind: 'text', text: content }] : []
  }
  if (!Array.isArray(content)) {
    return []
  }
  const out: ModelFabricIrPart[] = []
  for (const item of content) {
    if (!isJsonRecord(item)) {
      continue
    }
    if (item.type === 'text' && typeof item.text === 'string') {
      out.push({ kind: 'text', text: item.text })
    } else if (item.type === 'image_url') {
      const img = parseImageUrlPart(item.image_url)
      if (img) {
        out.push(img)
      }
    }
  }
  return out
}

function parseOpenAiToolChoice(raw: unknown): ModelFabricIrToolChoice | undefined {
  if (raw === 'auto' || raw === 'none') {
    return { kind: raw }
  }
  if (raw === 'required') {
    return { kind: 'any' }
  }
  if (isJsonRecord(raw) && raw.type === 'function' && isJsonRecord(raw.function)) {
    const name = raw.function.name
    if (typeof name === 'string' && name) {
      return { kind: 'tool', name }
    }
  }
  return undefined
}

export function parseOpenAiChatRequestToIr(body: Record<string, unknown>): ModelFabricIrRequest {
  const system: string[] = []
  const messages: ModelFabricIrMessage[] = []
  if (Array.isArray(body.messages)) {
    for (const item of body.messages) {
      if (!isJsonRecord(item) || typeof item.role !== 'string') {
        continue
      }
      if (item.role === 'system' || item.role === 'developer') {
        const text = flattenOpenAiContentText(item.content)
        if (text) {
          system.push(text)
        }
      } else if (item.role === 'user') {
        messages.push({ role: 'user', parts: parseUserParts(item.content) })
      } else if (item.role === 'tool') {
        const part: ModelFabricIrPart = {
          kind: 'tool_result',
          callId: typeof item.tool_call_id === 'string' ? item.tool_call_id : 'call_unknown',
          text: flattenOpenAiContentText(item.content),
          isError: false
        }
        const prev = messages.at(-1)
        if (prev && prev.role === 'user' && prev.parts.every((p) => p.kind === 'tool_result')) {
          prev.parts.push(part)
        } else {
          messages.push({ role: 'user', parts: [part] })
        }
      } else if (item.role === 'assistant') {
        messages.push({ role: 'assistant', parts: parseOpenAiAssistantParts(item) })
      }
    }
  }
  const tools: ModelFabricIrTool[] = []
  if (Array.isArray(body.tools)) {
    for (const item of body.tools) {
      if (!isJsonRecord(item) || item.type !== 'function' || !isJsonRecord(item.function)) {
        continue
      }
      const name = typeof item.function.name === 'string' ? item.function.name : ''
      if (!name) {
        continue
      }
      tools.push({
        name,
        kind: 'function',
        ...(typeof item.function.description === 'string'
          ? { description: item.function.description }
          : {}),
        inputSchema: isJsonRecord(item.function.parameters)
          ? item.function.parameters
          : { type: 'object', properties: {} }
      })
    }
  }
  const maxTokens = isNonNegativeInt(body.max_completion_tokens)
    ? Math.round(body.max_completion_tokens)
    : isNonNegativeInt(body.max_tokens)
      ? Math.round(body.max_tokens)
      : undefined
  const stopSequences =
    typeof body.stop === 'string'
      ? [body.stop]
      : Array.isArray(body.stop)
        ? body.stop.filter((s): s is string => typeof s === 'string')
        : undefined
  const reasoningEffort = parseReasoningEffort(body.reasoning_effort)
  const rawFmt = isJsonRecord(body.response_format) ? body.response_format : null
  const jsFmt = rawFmt && isJsonRecord(rawFmt.json_schema) ? rawFmt.json_schema : null
  const responseFormat: ModelFabricIrResponseFormat | undefined =
    rawFmt?.type === 'json_object' || rawFmt?.type === 'text'
      ? { kind: rawFmt.type }
      : rawFmt?.type === 'json_schema' && jsFmt && isJsonRecord(jsFmt.schema)
        ? {
            kind: 'json_schema',
            ...(typeof jsFmt.name === 'string' ? { name: jsFmt.name } : {}),
            schema: jsFmt.schema,
            ...(typeof jsFmt.strict === 'boolean' ? { strict: jsFmt.strict } : {})
          }
        : undefined
  return {
    model: typeof body.model === 'string' ? body.model : '',
    system,
    messages,
    tools,
    toolChoice: parseOpenAiToolChoice(body.tool_choice),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? { temperature: body.temperature }
      : {}),
    ...(typeof body.top_p === 'number' && Number.isFinite(body.top_p) ? { topP: body.top_p } : {}),
    ...(typeof body.parallel_tool_calls === 'boolean'
      ? { parallelToolCalls: body.parallel_tool_calls }
      : {}),
    ...(stopSequences && stopSequences.length > 0 ? { stopSequences } : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(responseFormat ? { responseFormat } : {}),
    stream: body.stream === true
  }
}
