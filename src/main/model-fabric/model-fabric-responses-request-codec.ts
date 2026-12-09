// OpenAI Responses API (`/v1/responses`) request <-> canonical IR codec.
import {
  isJsonRecord,
  isNonNegativeInt,
  type ModelFabricIrMessage,
  type ModelFabricIrPart,
  type ModelFabricIrReasoningSummary,
  type ModelFabricIrRequest,
  type ModelFabricIrResponseFormat,
  type ModelFabricIrTool,
  type ModelFabricIrToolChoice
} from './model-fabric-ir-types'
import { parseReasoningEffort } from './model-fabric-ir-normalization'
import {
  parseResponsesMessageParts,
  parseResponsesToolOutput
} from './model-fabric-responses-content-parts'
import {
  extractResponsesReasoningParts,
  extractResponsesTextContent
} from './model-fabric-responses-response-codec'

export { encodeIrToOpenAiResponsesRequest } from './model-fabric-responses-request-encoder'

function pushToolList(rawTools: readonly unknown[], out: ModelFabricIrTool[]): void {
  for (const item of rawTools) {
    if (!isJsonRecord(item) || typeof item.type !== 'string') {
      continue
    }
    if (item.type === 'namespace' && Array.isArray(item.tools)) {
      pushToolList(item.tools, out)
      continue
    }
    if (item.type === 'function' && typeof item.name === 'string' && item.name) {
      out.push({
        name: item.name,
        kind: 'function',
        ...(typeof item.description === 'string' ? { description: item.description } : {}),
        inputSchema: isJsonRecord(item.parameters)
          ? item.parameters
          : { type: 'object', properties: {} },
        ...(typeof item.strict === 'boolean' ? { strict: item.strict } : {})
      })
    } else if (item.type === 'custom' && typeof item.name === 'string' && item.name) {
      out.push({
        name: item.name,
        kind: 'custom',
        ...(typeof item.description === 'string' ? { description: item.description } : {}),
        inputSchema: {
          type: 'object',
          properties: { input: { type: 'string' } },
          required: ['input']
        },
        ...(isJsonRecord(item.format) ? { customFormat: item.format } : {})
      })
    } else if (item.type === 'web_search' || item.type === 'web_search_preview') {
      out.push({ name: 'web_search', kind: 'builtin', builtinKind: 'web_search', inputSchema: {} })
    } else if (item.type === 'code_interpreter') {
      out.push({
        name: 'code_execution',
        kind: 'builtin',
        builtinKind: 'code_execution',
        inputSchema: {}
      })
    } else if (item.type === 'image_generation') {
      out.push({
        name: 'image_generation',
        kind: 'builtin',
        builtinKind: 'image_generation',
        inputSchema: {}
      })
    } else {
      out.push({ name: item.type, kind: 'builtin', builtinKind: 'other', inputSchema: {} })
    }
  }
}

function parseResponsesToolChoice(raw: unknown): ModelFabricIrToolChoice | undefined {
  if (raw === 'auto' || raw === 'none') {
    return { kind: raw }
  }
  if (raw === 'required') {
    return { kind: 'any' }
  }
  if (!isJsonRecord(raw) || typeof raw.type !== 'string') {
    return undefined
  }
  if (
    (raw.type === 'function' || raw.type === 'custom') &&
    typeof raw.name === 'string' &&
    raw.name
  ) {
    return { kind: 'tool', name: raw.name }
  }
  if (raw.type === 'allowed_tools' && Array.isArray(raw.tools)) {
    const names = raw.tools
      .map((entry) => (isJsonRecord(entry) && typeof entry.name === 'string' ? entry.name : ''))
      .filter(Boolean)
    if (names.length > 0) {
      return { kind: 'allowed_tools', names, mode: raw.mode === 'required' ? 'any' : 'auto' }
    }
  }
  return undefined
}

function parseResponsesFormat(textCfg: unknown): ModelFabricIrResponseFormat | undefined {
  if (
    !isJsonRecord(textCfg) ||
    !isJsonRecord(textCfg.format) ||
    typeof textCfg.format.type !== 'string'
  ) {
    return undefined
  }
  const fmt = textCfg.format
  if (fmt.type === 'text' || fmt.type === 'json_object') {
    return { kind: fmt.type }
  }
  if (fmt.type === 'json_schema' && isJsonRecord(fmt.schema)) {
    return {
      kind: 'json_schema',
      ...(typeof fmt.name === 'string' ? { name: fmt.name } : {}),
      schema: fmt.schema,
      ...(typeof fmt.strict === 'boolean' ? { strict: fmt.strict } : {}),
      ...(typeof fmt.description === 'string' ? { description: fmt.description } : {})
    }
  }
  return undefined
}

function parseSummaryMode(raw: unknown): ModelFabricIrReasoningSummary | undefined {
  return raw === 'auto' || raw === 'concise' || raw === 'detailed' ? raw : undefined
}

export function parseOpenAiResponsesRequestToIr(
  body: Record<string, unknown>
): ModelFabricIrRequest {
  const system: string[] = []
  const developerSystem: string[] = []
  if (typeof body.instructions === 'string' && body.instructions.trim()) {
    system.push(body.instructions)
  }
  const messages: ModelFabricIrMessage[] = []
  const pushMsg = (role: 'user' | 'assistant', parts: ModelFabricIrPart[]) => {
    if (parts.length > 0) {
      messages.push({ role, parts })
    }
  }

  if (typeof body.input === 'string' && body.input) {
    pushMsg('user', [{ kind: 'text', text: body.input }])
  } else if (Array.isArray(body.input)) {
    for (const item of body.input) {
      if (!isJsonRecord(item)) {
        continue
      }
      const type = typeof item.type === 'string' ? item.type : ''
      if (type === 'reasoning') {
        pushMsg('assistant', extractResponsesReasoningParts(item))
      } else if (type === 'function_call' && typeof item.name === 'string') {
        pushMsg('assistant', [
          {
            kind: 'tool_call',
            id:
              typeof item.call_id === 'string' && item.call_id
                ? item.call_id
                : `call_${messages.length}`,
            ...(typeof item.id === 'string' ? { itemId: item.id } : {}),
            name: item.name,
            argsJson: typeof item.arguments === 'string' ? item.arguments : '{}',
            callKind: 'function'
          }
        ])
      } else if (type === 'custom_tool_call' && typeof item.name === 'string') {
        const rawInput = typeof item.input === 'string' ? item.input : ''
        pushMsg('assistant', [
          {
            kind: 'tool_call',
            id:
              typeof item.call_id === 'string' && item.call_id
                ? item.call_id
                : `call_${messages.length}`,
            ...(typeof item.id === 'string' ? { itemId: item.id } : {}),
            name: item.name,
            argsJson: JSON.stringify({ input: rawInput }),
            rawInput,
            callKind: 'custom'
          }
        ])
      } else if (
        (type === 'function_call_output' || type === 'custom_tool_call_output') &&
        typeof item.call_id === 'string'
      ) {
        const parsed = parseResponsesToolOutput(item.output)
        pushMsg('user', [
          {
            kind: 'tool_result',
            callId: item.call_id,
            ...(type === 'custom_tool_call_output' ? { callKind: 'custom' } : {}),
            text: parsed.text,
            isError: false,
            ...(parsed.images.length > 0 ? { images: parsed.images } : {})
          }
        ])
      } else if (typeof item.role === 'string') {
        if (item.role === 'system') {
          const text = extractResponsesTextContent(item.content)
          if (text) {
            system.push(text)
          }
        } else if (item.role === 'developer') {
          const text = extractResponsesTextContent(item.content)
          if (text) {
            system.push(text)
            developerSystem.push(text)
          }
        } else if (item.role === 'user' || item.role === 'assistant') {
          const phase =
            item.phase === 'commentary' || item.phase === 'final_answer' ? item.phase : undefined
          pushMsg(item.role, parseResponsesMessageParts(item.content, phase))
        }
      }
    }
  }

  const tools: ModelFabricIrTool[] = []
  if (Array.isArray(body.tools)) {
    pushToolList(body.tools, tools)
  }
  const reasoning = isJsonRecord(body.reasoning) ? body.reasoning : null
  const reasoningEffort = parseReasoningEffort(reasoning?.effort)
  const reasoningSummary = parseSummaryMode(reasoning?.summary)
  const prevId =
    typeof body.previous_response_id === 'string' && body.previous_response_id.trim()
      ? body.previous_response_id.trim()
      : undefined
  const responseFormat = parseResponsesFormat(body.text)

  return {
    model: typeof body.model === 'string' ? body.model : '',
    system,
    ...(developerSystem.length > 0 ? { developerSystem } : {}),
    messages,
    tools,
    toolChoice: parseResponsesToolChoice(body.tool_choice),
    ...(isNonNegativeInt(body.max_output_tokens)
      ? { maxTokens: Math.round(body.max_output_tokens) }
      : {}),
    ...(typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? { temperature: body.temperature }
      : {}),
    ...(typeof body.top_p === 'number' && Number.isFinite(body.top_p) ? { topP: body.top_p } : {}),
    ...(typeof body.parallel_tool_calls === 'boolean'
      ? { parallelToolCalls: body.parallel_tool_calls }
      : {}),
    stream: body.stream === true,
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(reasoningSummary ? { reasoningSummary } : {}),
    ...(responseFormat ? { responseFormat } : {}),
    ...(typeof body.store === 'boolean' ? { store: body.store } : {}),
    ...(prevId ? { previousResponseId: prevId } : {}),
    ...(Array.isArray(body.include)
      ? { include: body.include.filter((v): v is string => typeof v === 'string') }
      : {})
  }
}
