// OpenAI Chat Completions request <-> canonical IR codec.
import {
  isJsonRecord,
  isNonNegativeInt,
  normalizeIrTurnPairs,
  type ModelFabricIrImagePart,
  type ModelFabricIrMessage,
  type ModelFabricIrPart,
  type ModelFabricIrRequest,
  type ModelFabricIrTool,
  type ModelFabricIrToolChoice
} from './model-fabric-ir-types'
import {
  flattenOpenAiContentText,
  parseOpenAiAssistantParts
} from './model-fabric-openai-response-codec'

const DATA_URI_RE = /^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/i

function parseImageUrlPart(raw: unknown): ModelFabricIrImagePart | null {
  const obj = isJsonRecord(raw) ? raw : null
  const url = typeof raw === 'string' ? raw : typeof obj?.url === 'string' ? obj.url : ''
  if (!url) {
    return null
  }
  const detail = typeof obj?.detail === 'string' ? obj.detail : undefined
  const match = DATA_URI_RE.exec(url)
  return match
    ? {
        kind: 'image',
        mediaType: match[1]!,
        data: match[2]!.replace(/\s+/g, ''),
        ...(detail ? { detail } : {})
      }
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
    ...(stopSequences && stopSequences.length > 0 ? { stopSequences } : {}),
    stream: body.stream === true
  }
}

function encodeImagePart(img: ModelFabricIrImagePart): Record<string, unknown> | null {
  const url = img.data !== undefined ? `data:${img.mediaType};base64,${img.data}` : img.url
  return url
    ? { type: 'image_url', image_url: { url, ...(img.detail ? { detail: img.detail } : {}) } }
    : null
}

export function encodeIrToOpenAiChatRequest(
  ir: ModelFabricIrRequest,
  targetModel: string
): Record<string, unknown> {
  const messages: Record<string, unknown>[] = []
  if (ir.system.length > 0) {
    messages.push({ role: 'system', content: ir.system.join('\n\n') })
  }
  for (const msg of normalizeIrTurnPairs(ir.messages)) {
    if (msg.role === 'user') {
      const trailing: Record<string, unknown>[] = []
      for (const part of msg.parts) {
        if (part.kind === 'tool_result') {
          messages.push({
            role: 'tool',
            tool_call_id: part.callId,
            content: part.isError ? `[error] ${part.text}` : part.text
          })
          for (const img of part.images ?? []) {
            const encoded = encodeImagePart(img)
            if (encoded) {
              trailing.push(encoded)
            }
          }
        } else if (part.kind === 'text') {
          trailing.push({ type: 'text', text: part.text })
        } else if (part.kind === 'image') {
          const encoded = encodeImagePart(part)
          if (encoded) {
            trailing.push(encoded)
          }
        }
      }
      if (trailing.length > 0) {
        const allText = trailing.every((p) => p.type === 'text')
        messages.push({
          role: 'user',
          content: allText ? trailing.map((p) => String(p.text)).join('\n') : trailing
        })
      }
    } else {
      const texts: string[] = []
      const thoughts: string[] = []
      const toolCalls: Record<string, unknown>[] = []
      for (const part of msg.parts) {
        if (part.kind === 'text' && part.text) {
          texts.push(part.text)
        } else if (part.kind === 'thinking' && part.text && !part.sealed && !part.signedBy) {
          thoughts.push(part.text)
        } else if (part.kind === 'tool_call') {
          toolCalls.push({
            id: part.id,
            type: 'function',
            function: { name: part.name, arguments: part.argsJson || '{}' }
          })
        }
      }
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: texts.length > 0 ? texts.join('') : toolCalls.length > 0 ? null : ''
      }
      // DeepSeek R1 (`deepseek-reasoner`) requires `reasoning_content` on assistant tool-call turns.
      if (toolCalls.length > 0 && thoughts.length > 0) {
        entry.reasoning_content = thoughts.join('')
      }
      if (toolCalls.length > 0) {
        entry.tool_calls = toolCalls
      }
      messages.push(entry)
    }
  }
  const out: Record<string, unknown> = {
    model: targetModel || ir.model,
    messages,
    stream: ir.stream,
    ...(ir.stream ? { stream_options: { include_usage: true } } : {})
  }
  if (ir.maxTokens !== undefined && ir.maxTokens > 0) {
    out.max_tokens = ir.maxTokens
  }
  if (ir.temperature !== undefined) {
    out.temperature = ir.temperature
  }
  if (ir.topP !== undefined) {
    out.top_p = ir.topP
  }
  if (ir.stopSequences && ir.stopSequences.length > 0) {
    out.stop = ir.stopSequences
  }
  if (ir.tools.length > 0) {
    out.tools = ir.tools.map((tool) => ({
      type: 'function',
      function: {
        name: tool.name,
        ...(tool.description ? { description: tool.description } : {}),
        parameters: tool.inputSchema
      }
    }))
  }
  if (ir.toolChoice) {
    out.tool_choice =
      ir.toolChoice.kind === 'any'
        ? 'required'
        : ir.toolChoice.kind === 'tool'
          ? { type: 'function', function: { name: ir.toolChoice.name } }
          : ir.toolChoice.kind
  }
  return out
}
