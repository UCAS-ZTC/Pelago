// Encodes canonical IR requests into Gemini API (`/v1beta/models/*`) JSON payloads.
import { isJsonRecord, type ModelFabricIrRequest } from './model-fabric-ir-types'
import {
  assertStatelessCrossProtocol,
  effortToThinkingBudget,
  filterToolChoiceForNames,
  formatCustomToolDescription,
  normalizeIrTurnPairs,
  parseToolArgsObject,
  wrapCustomToolSchema
} from './model-fabric-ir-normalization'

/** Official Gemini sentinel accepted when replaying tool calls lacking a signed Gemini thought. */
export const GEMINI_SKIP_THOUGHT_SIGNATURE = 'skip_thought_signature_validator'

const GOOGLE_FILE_URI_RE = /^(?:gs:\/\/|https:\/\/generativelanguage\.googleapis\.com\/)/i
const SCHEMA_MAP_KEYS = new Set(['properties', '$defs', 'definitions', 'patternProperties'])
const SCHEMA_ARRAY_KEYS = new Set(['anyOf', 'oneOf', 'allOf', 'prefixItems'])
const SCHEMA_CHILD_KEYS = new Set([
  'items',
  'not',
  'additionalProperties',
  'contains',
  'if',
  'then',
  'else'
])

function sanitizeGeminiJsonSchema(
  schema: Record<string, unknown>,
  depth = 0
): Record<string, unknown> {
  if (depth > 24) {
    return schema
  }
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(schema)) {
    if (k === '$schema' || k === '$id') {
      continue
    }
    if (SCHEMA_MAP_KEYS.has(k) && isJsonRecord(v)) {
      const mapOut: Record<string, unknown> = {}
      for (const [propKey, propVal] of Object.entries(v)) {
        mapOut[propKey] = isJsonRecord(propVal)
          ? sanitizeGeminiJsonSchema(propVal, depth + 1)
          : propVal
      }
      out[k] = mapOut
    } else if (SCHEMA_ARRAY_KEYS.has(k) && Array.isArray(v)) {
      out[k] = v.map((item) =>
        isJsonRecord(item) ? sanitizeGeminiJsonSchema(item, depth + 1) : item
      )
    } else if (SCHEMA_CHILD_KEYS.has(k) && isJsonRecord(v)) {
      out[k] = sanitizeGeminiJsonSchema(v, depth + 1)
    } else {
      out[k] = v
    }
  }
  return out
}

function wrapGeminiFunctionResponse(text: string, isError: boolean): Record<string, unknown> {
  if (isError) {
    return { error: text || 'Tool execution failed.' }
  }
  const trimmed = text.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (isJsonRecord(parsed)) {
        return parsed
      }
    } catch {
      // Fall through to structured string envelope.
    }
  }
  return { output: text }
}

export function encodeIrToGeminiRequest(
  ir: ModelFabricIrRequest,
  options: { resolveThoughtSignature?: (callId: string) => string | undefined } = {}
): Record<string, unknown> {
  assertStatelessCrossProtocol(ir)
  const normalized = normalizeIrTurnPairs(ir.messages)
  const contents: Record<string, unknown>[] = []
  let prevModelCallNames = new Map<string, string>()

  for (const msg of normalized) {
    const role = msg.role === 'assistant' ? 'model' : 'user'
    const prevEntry = contents.at(-1)
    const mergingModel = role === 'model' && prevEntry?.role === 'model'
    const parts: Record<string, unknown>[] = []
    let sawFunctionCallInTurn =
      mergingModel &&
      Array.isArray(prevEntry.parts) &&
      prevEntry.parts.some((p) => isJsonRecord(p) && 'functionCall' in p)
    const turnCallNames = mergingModel ? new Map(prevModelCallNames) : new Map<string, string>()

    for (const part of msg.parts) {
      if (part.kind === 'text' && (part.text.length > 0 || Boolean(part.thoughtSignature))) {
        parts.push({
          text: part.text,
          ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {})
        })
      } else if (part.kind === 'thinking') {
        if (part.signedBy === 'gemini' && part.signature) {
          parts.push({ thought: true, text: part.text, thoughtSignature: part.signature })
        }
      } else if (part.kind === 'image') {
        if (part.data !== undefined) {
          parts.push({ inlineData: { mimeType: part.mediaType, data: part.data } })
        } else if (part.url && GOOGLE_FILE_URI_RE.test(part.url)) {
          parts.push({ fileData: { mimeType: part.mediaType, fileUri: part.url } })
        } else if (part.url) {
          // Zero server-side image fetch (avoids SSRF surface on non-Google external URLs).
          parts.push({ text: '[external image omitted]' })
        }
      } else if (part.kind === 'document') {
        if (part.data !== undefined) {
          parts.push({ inlineData: { mimeType: part.mediaType, data: part.data } })
        } else if (part.url && GOOGLE_FILE_URI_RE.test(part.url)) {
          parts.push({ fileData: { mimeType: part.mediaType, fileUri: part.url } })
        } else if (part.url) {
          parts.push({
            text: `[attached document omitted: ${part.filename ?? part.mediaType}]`
          })
        }
      } else if (part.kind === 'tool_call' && part.callKind !== 'server') {
        const cachedSig = part.thoughtSignature ?? options.resolveThoughtSignature?.(part.id)
        const sig =
          cachedSig ?? (!sawFunctionCallInTurn ? GEMINI_SKIP_THOUGHT_SIGNATURE : undefined)
        sawFunctionCallInTurn = true
        turnCallNames.set(part.id, part.name)
        parts.push({
          functionCall: {
            ...(part.id ? { id: part.id } : {}),
            name: part.name,
            args: parseToolArgsObject(part.argsJson)
          },
          ...(sig ? { thoughtSignature: sig } : {})
        })
      } else if (part.kind === 'tool_result') {
        // Skip orphan functionResponse when an earlier leading model turn was dropped.
        const matchedName = prevModelCallNames.get(part.callId)
        if (!matchedName) {
          continue
        }
        const imgParts: Record<string, unknown>[] = []
        for (const img of part.images ?? []) {
          if (img.data !== undefined) {
            imgParts.push({ inlineData: { mimeType: img.mediaType, data: img.data } })
          }
        }
        const supportsNestedResponseParts = /gemini-(?:[3-9]|\d{2})/i.test(ir.model)
        parts.push({
          functionResponse: {
            ...(part.callId ? { id: part.callId } : {}),
            name: matchedName,
            response: wrapGeminiFunctionResponse(part.text, part.isError),
            ...(imgParts.length > 0 && supportsNestedResponseParts ? { parts: imgParts } : {})
          }
        })
        if (imgParts.length > 0 && !supportsNestedResponseParts) {
          parts.push({ text: '[Screenshot returned by tool]' }, ...imgParts)
        }
      }
    }
    if (parts.length === 0 || (contents.length === 0 && role === 'model')) {
      continue
    }
    if (prevEntry && prevEntry.role === role && Array.isArray(prevEntry.parts)) {
      prevEntry.parts.push(...parts)
    } else {
      contents.push({ role, parts })
    }
    prevModelCallNames = role === 'model' ? turnCallNames : new Map()
  }

  const out: Record<string, unknown> = { contents }
  if (ir.system.length > 0) {
    out.systemInstruction = { parts: [{ text: ir.system.join('\n\n') }] }
  }
  const fnDecls: Record<string, unknown>[] = []
  const extraTools: Record<string, unknown>[] = []
  for (const tool of ir.tools) {
    if (tool.kind === 'builtin') {
      if (tool.builtinKind === 'web_search') {
        extraTools.push({ googleSearch: {} })
      } else if (tool.builtinKind === 'code_execution') {
        extraTools.push({ codeExecution: {} })
      } else if (tool.builtinKind === 'url_context') {
        extraTools.push({ urlContext: {} })
      }
    } else {
      const description = formatCustomToolDescription(tool)
      fnDecls.push({
        name: tool.name,
        ...(description ? { description } : {}),
        parametersJsonSchema: sanitizeGeminiJsonSchema(wrapCustomToolSchema(tool))
      })
    }
  }
  const toolsOut: Record<string, unknown>[] = [
    ...(fnDecls.length > 0 ? [{ functionDeclarations: fnDecls }] : []),
    ...extraTools
  ]
  if (toolsOut.length > 0) {
    out.tools = toolsOut
  }
  const fnNames = new Set(fnDecls.map((d) => String(d.name)))
  const choice = filterToolChoiceForNames(ir.toolChoice, fnNames)
  if (choice) {
    const fc: Record<string, unknown> =
      choice.kind === 'any'
        ? { mode: 'ANY' }
        : choice.kind === 'none'
          ? { mode: 'NONE' }
          : choice.kind === 'tool'
            ? { mode: 'ANY', allowedFunctionNames: [choice.name] }
            : choice.kind === 'allowed_tools'
              ? {
                  mode: choice.mode === 'any' ? 'ANY' : 'AUTO',
                  allowedFunctionNames: choice.names
                }
              : { mode: 'AUTO' }
    out.toolConfig = { functionCallingConfig: fc }
  }
  const gen: Record<string, unknown> = {}
  if (ir.maxTokens !== undefined && ir.maxTokens > 0) {
    const ctxCap =
      ir.targetContextWindowTokens !== undefined && ir.targetContextWindowTokens > 0
        ? Math.max(256, Math.floor(ir.targetContextWindowTokens * 0.5))
        : undefined
    gen.maxOutputTokens =
      ctxCap !== undefined ? Math.min(Math.floor(ir.maxTokens), ctxCap) : Math.floor(ir.maxTokens)
  }
  if (ir.temperature !== undefined) {
    gen.temperature = ir.temperature
  }
  if (ir.topP !== undefined) {
    gen.topP = ir.topP
  }
  if (ir.stopSequences && ir.stopSequences.length > 0) {
    gen.stopSequences = ir.stopSequences
  }
  const budget = ir.thinkingBudgetTokens ?? effortToThinkingBudget(ir.reasoningEffort)
  if (budget !== undefined && budget > 0) {
    gen.thinkingConfig = { includeThoughts: true, thinkingBudget: budget }
  }
  if (ir.responseFormat?.kind === 'json_object') {
    gen.responseMimeType = 'application/json'
  } else if (ir.responseFormat?.kind === 'json_schema') {
    gen.responseMimeType = 'application/json'
    gen.responseJsonSchema = sanitizeGeminiJsonSchema(ir.responseFormat.schema)
  }
  if (Object.keys(gen).length > 0) {
    out.generationConfig = gen
  }
  return out
}
