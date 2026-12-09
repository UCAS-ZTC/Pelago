// Gemini API (`/v1beta/models/*`) request <-> canonical IR codec.
import {
  isJsonRecord,
  isNonNegativeInt,
  type ModelFabricIrImagePart,
  type ModelFabricIrMessage,
  type ModelFabricIrPart,
  type ModelFabricIrRequest,
  type ModelFabricIrResponseFormat,
  type ModelFabricIrTool
} from './model-fabric-ir-types'
import { parseReasoningEffort } from './model-fabric-ir-normalization'
import {
  parseGeminiSystem,
  parseGeminiToolChoice,
  unwrapGeminiFunctionResponse
} from './model-fabric-gemini-response-codec'
export {
  GEMINI_SKIP_THOUGHT_SIGNATURE,
  encodeIrToGeminiRequest
} from './model-fabric-gemini-request-encoder'

export function parseGeminiRequestToIr(
  body: Record<string, unknown>,
  modelHint: string,
  stream: boolean
): ModelFabricIrRequest {
  const system: string[] = []
  parseGeminiSystem(body.systemInstruction ?? body.system_instruction, system)

  const pendingIdsByName = new Map<string, string[]>()
  const messages: ModelFabricIrMessage[] = []
  const contents = Array.isArray(body.contents) ? body.contents : []
  for (let turnIdx = 0; turnIdx < contents.length; turnIdx += 1) {
    const entry = contents[turnIdx]
    if (!isJsonRecord(entry) || !Array.isArray(entry.parts)) {
      continue
    }
    const role: 'user' | 'assistant' = entry.role === 'model' ? 'assistant' : 'user'
    if (role === 'assistant' && messages.at(-1)?.role === 'user') {
      pendingIdsByName.clear()
    }
    const parts: ModelFabricIrPart[] = []
    for (let partIdx = 0; partIdx < entry.parts.length; partIdx += 1) {
      const part = entry.parts[partIdx]
      if (!isJsonRecord(part)) {
        continue
      }
      const sig =
        typeof part.thoughtSignature === 'string' && part.thoughtSignature
          ? part.thoughtSignature
          : typeof part.thought_signature === 'string' && part.thought_signature
            ? part.thought_signature
            : undefined
      if (part.thought === true && (typeof part.text === 'string' || sig !== undefined)) {
        parts.push({
          kind: 'thinking',
          text: typeof part.text === 'string' ? part.text : '',
          ...(sig ? { signature: sig, signedBy: 'gemini' } : {})
        })
      } else if (typeof part.text === 'string' && (part.text.length > 0 || sig !== undefined)) {
        parts.push({ kind: 'text', text: part.text, ...(sig ? { thoughtSignature: sig } : {}) })
      } else if (isJsonRecord(part.inlineData ?? part.inline_data)) {
        const inline = part.inlineData ?? part.inline_data
        if (isJsonRecord(inline) && typeof inline.data === 'string') {
          const mime =
            typeof inline.mimeType === 'string'
              ? inline.mimeType
              : typeof inline.mime_type === 'string'
                ? inline.mime_type
                : 'image/png'
          parts.push(
            mime.startsWith('image/')
              ? { kind: 'image', mediaType: mime, data: inline.data }
              : { kind: 'document', mediaType: mime, data: inline.data }
          )
        }
      } else if (isJsonRecord(part.fileData ?? part.file_data)) {
        const rawFile = part.fileData ?? part.file_data
        if (isJsonRecord(rawFile)) {
          const uri =
            typeof rawFile.fileUri === 'string'
              ? rawFile.fileUri
              : typeof rawFile.file_uri === 'string'
                ? rawFile.file_uri
                : ''
          const mime =
            typeof rawFile.mimeType === 'string'
              ? rawFile.mimeType
              : typeof rawFile.mime_type === 'string'
                ? rawFile.mime_type
                : 'image/*'
          if (uri) {
            parts.push(
              mime.startsWith('image/')
                ? { kind: 'image', mediaType: mime, url: uri }
                : { kind: 'document', mediaType: mime, url: uri }
            )
          }
        }
      } else if (isJsonRecord(part.functionCall ?? part.function_call)) {
        const rawCall = part.functionCall ?? part.function_call
        if (isJsonRecord(rawCall) && typeof rawCall.name === 'string' && rawCall.name) {
          const callId =
            typeof rawCall.id === 'string' && rawCall.id
              ? rawCall.id
              : `gem_call_${turnIdx}_${partIdx}`
          const queue = pendingIdsByName.get(rawCall.name) ?? []
          queue.push(callId)
          pendingIdsByName.set(rawCall.name, queue)
          parts.push({
            kind: 'tool_call',
            id: callId,
            name: rawCall.name,
            argsJson: JSON.stringify(isJsonRecord(rawCall.args) ? rawCall.args : {}),
            ...(sig ? { thoughtSignature: sig } : {})
          })
        }
      } else if (isJsonRecord(part.functionResponse ?? part.function_response)) {
        const rawResp = part.functionResponse ?? part.function_response
        if (isJsonRecord(rawResp) && typeof rawResp.name === 'string' && rawResp.name) {
          const queue = pendingIdsByName.get(rawResp.name)
          const explicitId = typeof rawResp.id === 'string' && rawResp.id ? rawResp.id : undefined
          const callId = explicitId ?? queue?.shift() ?? `gem_call_orphan_${turnIdx}_${partIdx}`
          if (explicitId && queue) {
            const idx = queue.indexOf(explicitId)
            if (idx !== -1) {
              queue.splice(idx, 1)
            }
          }
          const unpacked = unwrapGeminiFunctionResponse(rawResp.response)
          const images: ModelFabricIrImagePart[] = []
          if (Array.isArray(rawResp.parts)) {
            for (const sub of rawResp.parts) {
              const subInline = isJsonRecord(sub) ? (sub.inlineData ?? sub.inline_data) : null
              if (isJsonRecord(subInline) && typeof subInline.data === 'string') {
                const mime =
                  typeof subInline.mimeType === 'string'
                    ? subInline.mimeType
                    : typeof subInline.mime_type === 'string'
                      ? subInline.mime_type
                      : 'image/png'
                if (mime.startsWith('image/')) {
                  images.push({ kind: 'image', mediaType: mime, data: subInline.data })
                }
              }
            }
          }
          parts.push({
            kind: 'tool_result',
            callId,
            name: rawResp.name,
            text: unpacked.text,
            isError: unpacked.isError,
            ...(images.length > 0 ? { images } : {})
          })
        }
      }
    }
    if (parts.length > 0) {
      messages.push({ role, parts })
    }
  }

  const tools: ModelFabricIrTool[] = []
  if (Array.isArray(body.tools)) {
    for (const entry of body.tools) {
      if (!isJsonRecord(entry)) {
        continue
      }
      const decls = entry.functionDeclarations ?? entry.function_declarations
      if (Array.isArray(decls)) {
        for (const fn of decls) {
          if (!isJsonRecord(fn) || typeof fn.name !== 'string' || !fn.name) {
            continue
          }
          const schema = isJsonRecord(fn.parametersJsonSchema)
            ? fn.parametersJsonSchema
            : isJsonRecord(fn.parameters)
              ? fn.parameters
              : { type: 'object', properties: {} }
          tools.push({
            name: fn.name,
            kind: 'function',
            ...(typeof fn.description === 'string' ? { description: fn.description } : {}),
            inputSchema: schema
          })
        }
      }
      if ('googleSearch' in entry || 'google_search' in entry) {
        tools.push({
          name: 'web_search',
          kind: 'builtin',
          builtinKind: 'web_search',
          inputSchema: {}
        })
      }
      if ('codeExecution' in entry || 'code_execution' in entry) {
        tools.push({
          name: 'code_execution',
          kind: 'builtin',
          builtinKind: 'code_execution',
          inputSchema: {}
        })
      }
      if ('urlContext' in entry || 'url_context' in entry) {
        tools.push({
          name: 'url_context',
          kind: 'builtin',
          builtinKind: 'url_context',
          inputSchema: {}
        })
      }
    }
  }

  const gen = isJsonRecord(body.generationConfig)
    ? body.generationConfig
    : isJsonRecord(body.generation_config)
      ? body.generation_config
      : null
  const thinking =
    gen && isJsonRecord(gen.thinkingConfig)
      ? gen.thinkingConfig
      : gen && isJsonRecord(gen.thinking_config)
        ? gen.thinking_config
        : null
  const thinkingBudgetTokens =
    thinking && isNonNegativeInt(thinking.thinkingBudget ?? thinking.thinking_budget)
      ? Math.round(Number(thinking.thinkingBudget ?? thinking.thinking_budget))
      : undefined
  const reasoningEffort = parseReasoningEffort(thinking?.thinkingLevel ?? thinking?.thinking_level)
  const rawJsonSchema = gen?.responseJsonSchema ?? gen?.responseSchema
  const responseFormat: ModelFabricIrResponseFormat | undefined = isJsonRecord(rawJsonSchema)
    ? { kind: 'json_schema', schema: rawJsonSchema }
    : gen?.responseMimeType === 'application/json'
      ? { kind: 'json_object' }
      : undefined

  return {
    model: modelHint,
    system,
    messages,
    tools,
    toolChoice: parseGeminiToolChoice(body.toolConfig ?? body.tool_config),
    ...(gen && isNonNegativeInt(gen.maxOutputTokens)
      ? { maxTokens: Math.round(gen.maxOutputTokens) }
      : {}),
    ...(gen && typeof gen.temperature === 'number' && Number.isFinite(gen.temperature)
      ? { temperature: gen.temperature }
      : {}),
    ...(gen && typeof gen.topP === 'number' && Number.isFinite(gen.topP) ? { topP: gen.topP } : {}),
    ...(gen && Array.isArray(gen.stopSequences)
      ? { stopSequences: gen.stopSequences.filter((s): s is string => typeof s === 'string') }
      : {}),
    stream,
    ...(thinkingBudgetTokens !== undefined && thinkingBudgetTokens > 0
      ? { thinkingBudgetTokens }
      : {}),
    ...(reasoningEffort ? { reasoningEffort } : {}),
    ...(responseFormat ? { responseFormat } : {})
  }
}
