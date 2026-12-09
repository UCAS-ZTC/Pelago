// Gemini API (`/v1beta/models/*`) response <-> canonical IR codec and exact usage extractor.
import {
  emptyIrUsage,
  isJsonRecord,
  isNonNegativeInt,
  type ModelFabricIrPart,
  type ModelFabricIrResponse,
  type ModelFabricIrStopReason,
  type ModelFabricIrToolChoice,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import { parseToolArgsObject } from './model-fabric-ir-normalization'

export function unwrapGeminiFunctionResponse(resp: unknown): { text: string; isError: boolean } {
  if (!isJsonRecord(resp)) {
    return { text: resp == null ? '' : String(resp), isError: false }
  }
  if (typeof resp.error === 'string' && Object.keys(resp).length === 1) {
    return { text: resp.error, isError: true }
  }
  if (typeof resp.output === 'string' && Object.keys(resp).length === 1) {
    return { text: resp.output, isError: false }
  }
  if (typeof resp.result === 'string' && Object.keys(resp).length === 1) {
    return { text: resp.result, isError: false }
  }
  return { text: JSON.stringify(resp), isError: Boolean(resp.is_error || resp.error) }
}

export function parseGeminiSystem(raw: unknown, out: string[]): void {
  if (!isJsonRecord(raw) || !Array.isArray(raw.parts)) {
    return
  }
  const chunks: string[] = []
  for (const part of raw.parts) {
    if (isJsonRecord(part) && typeof part.text === 'string' && part.text) {
      chunks.push(part.text)
    }
  }
  if (chunks.length > 0) {
    out.push(chunks.join('\n'))
  }
}

export function parseGeminiToolChoice(toolConfig: unknown): ModelFabricIrToolChoice | undefined {
  if (!isJsonRecord(toolConfig)) {
    return undefined
  }
  const cfg = isJsonRecord(toolConfig.functionCallingConfig)
    ? toolConfig.functionCallingConfig
    : isJsonRecord(toolConfig.function_calling_config)
      ? toolConfig.function_calling_config
      : null
  if (!cfg) {
    return undefined
  }
  const mode = typeof cfg.mode === 'string' ? cfg.mode.toUpperCase() : ''
  const rawNames = Array.isArray(cfg.allowedFunctionNames)
    ? cfg.allowedFunctionNames
    : Array.isArray(cfg.allowed_function_names)
      ? cfg.allowed_function_names
      : []
  const names = rawNames.filter((n): n is string => typeof n === 'string' && n.length > 0)
  if (names.length > 0) {
    if (names.length === 1 && mode === 'ANY') {
      return { kind: 'tool', name: names[0]! }
    }
    return { kind: 'allowed_tools', names, mode: mode === 'ANY' ? 'any' : 'auto' }
  }
  return mode === 'ANY'
    ? { kind: 'any' }
    : mode === 'NONE'
      ? { kind: 'none' }
      : mode === 'AUTO'
        ? { kind: 'auto' }
        : undefined
}

/** Extracts exact Gemini usage; includes `thoughtsTokenCount` in `outputTokens` to match billing. */
export function extractGeminiUsage(raw: unknown): ModelFabricIrUsage {
  const usage = emptyIrUsage()
  if (!isJsonRecord(raw)) {
    return usage
  }
  const promptBase = isNonNegativeInt(raw.promptTokenCount) ? Math.round(raw.promptTokenCount) : 0
  const toolPrompt = isNonNegativeInt(raw.toolUsePromptTokenCount)
    ? Math.round(raw.toolUsePromptTokenCount)
    : 0
  const totalPrompt = promptBase + toolPrompt
  const cached = isNonNegativeInt(raw.cachedContentTokenCount)
    ? Math.round(raw.cachedContentTokenCount)
    : 0
  const candidates = isNonNegativeInt(raw.candidatesTokenCount)
    ? Math.round(raw.candidatesTokenCount)
    : 0
  const thoughts = isNonNegativeInt(raw.thoughtsTokenCount) ? Math.round(raw.thoughtsTokenCount) : 0
  // Gemini `promptTokenCount` includes `cachedContentTokenCount`; keep `inputTokens` uncached.
  usage.inputTokens = Math.max(0, totalPrompt - cached)
  usage.outputTokens = candidates + thoughts
  usage.cacheReadTokens = cached
  return usage
}

export function mapGeminiFinishReason(
  reason: unknown,
  hasToolCalls: boolean
): ModelFabricIrStopReason {
  if (
    hasToolCalls &&
    (reason === undefined || reason === 'STOP' || reason === 'FINISH_REASON_UNSPECIFIED')
  ) {
    return 'tool_use'
  }
  switch (reason) {
    case 'MAX_TOKENS':
      return 'max_tokens'
    case 'SAFETY':
    case 'RECITATION':
    case 'BLOCKLIST':
    case 'PROHIBITED_CONTENT':
    case 'SPII':
      return 'content_filter'
    case 'MALFORMED_FUNCTION_CALL':
    case 'OTHER':
      return 'incomplete'
    default:
      return hasToolCalls ? 'tool_use' : 'end_turn'
  }
}

export function mapIrStopToGeminiFinish(reason: ModelFabricIrStopReason): string {
  switch (reason) {
    case 'max_tokens':
      return 'MAX_TOKENS'
    case 'content_filter':
      return 'SAFETY'
    case 'incomplete':
      return 'OTHER'
    default:
      return 'STOP'
  }
}

export function encodeGeminiUsageMetadata(usage: ModelFabricIrUsage): Record<string, unknown> {
  const promptTotal = usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens
  return {
    promptTokenCount: promptTotal,
    candidatesTokenCount: usage.outputTokens,
    totalTokenCount: promptTotal + usage.outputTokens,
    ...(usage.cacheReadTokens > 0 ? { cachedContentTokenCount: usage.cacheReadTokens } : {})
  }
}

export function parseGeminiResponseToIr(
  body: Record<string, unknown>,
  fallbackModel: string
): ModelFabricIrResponse {
  const candidates = Array.isArray(body.candidates) ? body.candidates : []
  const first = isJsonRecord(candidates[0]) ? candidates[0] : null
  const content = first && isJsonRecord(first.content) ? first.content : null
  const rawParts = content && Array.isArray(content.parts) ? content.parts : []
  const parts: ModelFabricIrPart[] = []
  let seq = 0
  for (const part of rawParts) {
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
    } else if (isJsonRecord(part.functionCall ?? part.function_call)) {
      const rawCall = part.functionCall ?? part.function_call
      if (isJsonRecord(rawCall) && typeof rawCall.name === 'string' && rawCall.name) {
        parts.push({
          kind: 'tool_call',
          id:
            typeof rawCall.id === 'string' && rawCall.id
              ? rawCall.id
              : `call_gem_${Date.now()}_${seq++}`,
          name: rawCall.name,
          argsJson: JSON.stringify(isJsonRecord(rawCall.args) ? rawCall.args : {}),
          ...(sig ? { thoughtSignature: sig } : {})
        })
      }
    }
  }
  const hasToolCalls = parts.some((p) => p.kind === 'tool_call')
  return {
    id:
      typeof body.responseId === 'string' && body.responseId
        ? body.responseId
        : `gem_${Date.now()}`,
    model:
      typeof body.modelVersion === 'string' && body.modelVersion
        ? body.modelVersion
        : fallbackModel,
    parts,
    stopReason: mapGeminiFinishReason(first?.finishReason, hasToolCalls),
    usage: extractGeminiUsage(body.usageMetadata)
  }
}

export function encodeIrToGeminiResponse(ir: ModelFabricIrResponse): Record<string, unknown> {
  const parts: Record<string, unknown>[] = []
  let seq = 0
  for (const part of ir.parts) {
    if (
      part.kind === 'thinking' &&
      !part.sealed &&
      (part.text.length > 0 || (part.signedBy === 'gemini' && Boolean(part.signature)))
    ) {
      parts.push({
        thought: true,
        text: part.text,
        ...(part.signedBy === 'gemini' && part.signature
          ? { thoughtSignature: part.signature }
          : {})
      })
    } else if (part.kind === 'text' && (part.text.length > 0 || Boolean(part.thoughtSignature))) {
      parts.push({
        text: part.text,
        ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {})
      })
    } else if (part.kind === 'tool_call') {
      parts.push({
        functionCall: {
          id: part.id || `call_gem_${seq++}`,
          name: part.name,
          args: parseToolArgsObject(part.argsJson)
        },
        ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {})
      })
    }
  }
  return {
    responseId: ir.id,
    modelVersion: ir.model,
    candidates: [
      {
        index: 0,
        content: { role: 'model', parts },
        finishReason: mapIrStopToGeminiFinish(ir.stopReason)
      }
    ],
    usageMetadata: encodeGeminiUsageMetadata(ir.usage)
  }
}
