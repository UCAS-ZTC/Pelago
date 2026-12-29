// Unified 4x4 hub-and-spoke protocol bridge for requests, responses, and SSE streaming.
import type { ModelFabricCacheSignal } from './model-fabric-cache-signal'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import {
  joinGeminiActionEndpoint,
  joinProviderEndpoint
} from '../../shared/model-fabric/model-fabric-url-normalization'
import {
  encodeIrToAnthropicRequest,
  parseAnthropicRequestToIr
} from './model-fabric-anthropic-request-codec'
import {
  encodeIrToAnthropicResponse,
  parseAnthropicResponseToIr
} from './model-fabric-anthropic-response-codec'
import {
  encodeIrToGeminiRequest,
  parseGeminiRequestToIr
} from './model-fabric-gemini-request-codec'
import {
  encodeIrToGeminiResponse,
  parseGeminiResponseToIr
} from './model-fabric-gemini-response-codec'
import {
  emptyIrUsage,
  hasAnyIrUsage,
  type ModelFabricIrRequest,
  type ModelFabricIrResponse,
  type ModelFabricIrUsage,
  type ModelFabricToolGroup
} from './model-fabric-ir-types'
import {
  encodeIrToOpenAiChatRequest,
  parseOpenAiChatRequestToIr
} from './model-fabric-openai-request-codec'
import {
  encodeIrToOpenAiChatResponse,
  parseOpenAiChatResponseToIr
} from './model-fabric-openai-response-codec'
import { stripUnsupportedReasoningFromIr } from './model-fabric-reasoning-support'
import {
  encodeIrToOpenAiResponsesRequest,
  parseOpenAiResponsesRequestToIr
} from './model-fabric-responses-request-codec'
import {
  encodeIrToOpenAiResponsesResponse,
  parseOpenAiResponsesResponseToIr
} from './model-fabric-responses-response-codec'
import { emitAnthropicSseStream } from './model-fabric-sse-anthropic-emitter'
import { parseAnthropicSseStream } from './model-fabric-sse-anthropic-parser'
import { emitGeminiSseStream } from './model-fabric-sse-gemini-emitter'
import { parseGeminiSseStream } from './model-fabric-sse-gemini-parser'
import { emitOpenAiChatSseStream } from './model-fabric-sse-openai-chat-emitter'
import { parseOpenAiChatSseStream } from './model-fabric-sse-openai-chat-parser'
import { emitOpenAiResponsesSseStream } from './model-fabric-sse-responses-emitter'
import { parseOpenAiResponsesSseStream } from './model-fabric-sse-responses-parser'
import {
  isCumulativePromptProtocol,
  mergeStreamUsage,
  type ModelFabricReplyToolForms,
  type ModelFabricStreamEmitterFn,
  type ModelFabricStreamEvent,
  type ModelFabricStreamParserFn,
  type ModelFabricStreamWriteFn
} from './model-fabric-stream-ir-types'
import { irResponseToStreamEvents, redactStreamErrors } from './model-fabric-stream-synthesis'

export { irResponseToStreamEvents, redactStreamErrors } from './model-fabric-stream-synthesis'

export type ModelFabricProtocolAdapter = {
  readonly protocol: ModelFabricProtocol
  readonly parseRequestToIr: (
    body: Record<string, unknown>,
    options: { modelHint: string; stream: boolean }
  ) => ModelFabricIrRequest
  readonly encodeIrToRequest: (
    ir: ModelFabricIrRequest,
    targetModel: string,
    options: { resolveThoughtSignature?: (callId: string) => string | undefined }
  ) => Record<string, unknown>
  readonly parseResponseToIr: (
    body: Record<string, unknown>,
    fallbackModel: string
  ) => ModelFabricIrResponse
  readonly encodeIrToResponse: (
    ir: ModelFabricIrResponse,
    options: ModelFabricReplyToolForms
  ) => Record<string, unknown>
  readonly resolveUpstreamUrl: (
    baseUrl: string,
    targetModel: string,
    wantStream: boolean
  ) => string
  readonly streamParser: ModelFabricStreamParserFn
  readonly streamEmitter: ModelFabricStreamEmitterFn
  readonly cumulativePromptUsage: boolean
}

export const MODEL_FABRIC_PROTOCOL_ADAPTERS = {
  'anthropic-messages': {
    protocol: 'anthropic-messages',
    parseRequestToIr: (body) => parseAnthropicRequestToIr(body),
    encodeIrToRequest: (ir, targetModel) => encodeIrToAnthropicRequest(ir, targetModel),
    parseResponseToIr: (body) => parseAnthropicResponseToIr(body),
    encodeIrToResponse: (ir) => encodeIrToAnthropicResponse(ir),
    resolveUpstreamUrl: (baseUrl) => joinProviderEndpoint(baseUrl, 'anthropic-messages'),
    streamParser: parseAnthropicSseStream,
    streamEmitter: emitAnthropicSseStream,
    cumulativePromptUsage: false
  },
  'openai-chat': {
    protocol: 'openai-chat',
    parseRequestToIr: (body) => parseOpenAiChatRequestToIr(body),
    encodeIrToRequest: (ir, targetModel) => encodeIrToOpenAiChatRequest(ir, targetModel),
    parseResponseToIr: (body) => parseOpenAiChatResponseToIr(body),
    encodeIrToResponse: (ir) => encodeIrToOpenAiChatResponse(ir),
    resolveUpstreamUrl: (baseUrl) => joinProviderEndpoint(baseUrl, 'chat-completions'),
    streamParser: parseOpenAiChatSseStream,
    streamEmitter: emitOpenAiChatSseStream,
    cumulativePromptUsage: true
  },
  'openai-responses': {
    protocol: 'openai-responses',
    parseRequestToIr: (body) => parseOpenAiResponsesRequestToIr(body),
    encodeIrToRequest: (ir, targetModel) => encodeIrToOpenAiResponsesRequest(ir, targetModel),
    parseResponseToIr: (body) => parseOpenAiResponsesResponseToIr(body),
    encodeIrToResponse: (ir, options) =>
      encodeIrToOpenAiResponsesResponse(ir, options.customToolNames, options.toolGroups),
    resolveUpstreamUrl: (baseUrl) => joinProviderEndpoint(baseUrl, 'responses'),
    streamParser: parseOpenAiResponsesSseStream,
    streamEmitter: emitOpenAiResponsesSseStream,
    cumulativePromptUsage: false
  },
  gemini: {
    protocol: 'gemini',
    parseRequestToIr: (body, options) =>
      parseGeminiRequestToIr(body, options.modelHint, options.stream),
    encodeIrToRequest: (ir, _targetModel, options) =>
      encodeIrToGeminiRequest(ir, { resolveThoughtSignature: options.resolveThoughtSignature }),
    parseResponseToIr: (body, fallbackModel) => parseGeminiResponseToIr(body, fallbackModel),
    encodeIrToResponse: (ir) => encodeIrToGeminiResponse(ir),
    resolveUpstreamUrl: (baseUrl, targetModel, wantStream) =>
      joinGeminiActionEndpoint(
        baseUrl,
        targetModel,
        wantStream ? 'streamGenerateContent' : 'generateContent'
      ),
    streamParser: parseGeminiSseStream,
    streamEmitter: emitGeminiSseStream,
    cumulativePromptUsage: true
  }
} as const satisfies Record<ModelFabricProtocol, ModelFabricProtocolAdapter>

export function getModelFabricProtocolAdapter(
  protocol: ModelFabricProtocol
): ModelFabricProtocolAdapter {
  return MODEL_FABRIC_PROTOCOL_ADAPTERS[protocol]
}

export function parseRequestToIr(
  protocol: ModelFabricProtocol,
  body: Record<string, unknown>,
  options: { modelHint: string; stream: boolean }
): ModelFabricIrRequest {
  return getModelFabricProtocolAdapter(protocol).parseRequestToIr(body, options)
}

export function encodeIrForProtocol(
  protocol: ModelFabricProtocol,
  ir: ModelFabricIrRequest,
  targetModel: string,
  options: { resolveThoughtSignature?: (callId: string) => string | undefined } = {}
): Record<string, unknown> {
  const effectiveIr = stripUnsupportedReasoningFromIr(ir, targetModel)
  return getModelFabricProtocolAdapter(protocol).encodeIrToRequest(
    effectiveIr,
    targetModel,
    options
  )
}

export function parseResponseToIr(
  protocol: ModelFabricProtocol,
  body: Record<string, unknown>,
  fallbackModel: string
): ModelFabricIrResponse {
  return getModelFabricProtocolAdapter(protocol).parseResponseToIr(body, fallbackModel)
}

export function encodeIrResponseForProtocol(
  protocol: ModelFabricProtocol,
  ir: ModelFabricIrResponse,
  options: ModelFabricReplyToolForms = {}
): Record<string, unknown> {
  return getModelFabricProtocolAdapter(protocol).encodeIrToResponse(ir, options)
}

export function resolveCrossProtocolUpstreamUrl(
  baseUrl: string,
  upstreamProtocol: ModelFabricProtocol,
  targetModel: string,
  wantStream: boolean
): string {
  return getModelFabricProtocolAdapter(upstreamProtocol).resolveUpstreamUrl(
    baseUrl,
    targetModel,
    wantStream
  )
}

export function recordResponseThoughtSignatures(
  ir: ModelFabricIrResponse,
  save?: (callId: string, signature: string) => void
): void {
  if (!save) {
    return
  }
  for (const part of ir.parts) {
    if (part.kind === 'tool_call' && part.thoughtSignature) {
      save(part.id, part.thoughtSignature)
    }
  }
}

export function getStreamParser(protocol: ModelFabricProtocol): ModelFabricStreamParserFn {
  return getModelFabricProtocolAdapter(protocol).streamParser
}

function getStreamEmitter(protocol: ModelFabricProtocol): ModelFabricStreamEmitterFn {
  return getModelFabricProtocolAdapter(protocol).streamEmitter
}

/** Synthesizes a dialect-native SSE stream when a cross-protocol upstream returns JSON for `stream: true`. */
export async function emitIrResponseAsSse(params: {
  incomingProtocol: ModelFabricProtocol
  response: ModelFabricIrResponse
  writeText: ModelFabricStreamWriteFn
  model: string
  customToolNames?: ReadonlySet<string>
  toolGroups?: ReadonlyMap<string, ModelFabricToolGroup>
  onThoughtSignature?: (callId: string, signature: string) => void
}): Promise<ModelFabricIrUsage> {
  const emitter = getStreamEmitter(params.incomingProtocol)
  return emitter(irResponseToStreamEvents(params.response), params.writeText, {
    model: params.model,
    customToolNames: params.customToolNames,
    toolGroups: params.toolGroups,
    onThoughtSignature: params.onThoughtSignature
  })
}

export async function streamCrossProtocolSse(params: {
  incomingProtocol: ModelFabricProtocol
  upstreamProtocol: ModelFabricProtocol
  body: ReadableStream<Uint8Array>
  writeText: ModelFabricStreamWriteFn
  model: string
  signal?: AbortSignal
  stallMs?: number
  customToolNames?: ReadonlySet<string>
  toolGroups?: ReadonlyMap<string, ModelFabricToolGroup>
  allowedToolNames?: ReadonlySet<string>
  redactSecrets?: readonly string[]
  onThoughtSignature?: (callId: string, signature: string) => void
  onCacheSignal?: (signal: ModelFabricCacheSignal) => void
  onUsageSnapshot?: (usage: ModelFabricIrUsage) => void
}): Promise<ModelFabricIrUsage> {
  const parser = getStreamParser(params.upstreamProtocol)
  const emitter = getStreamEmitter(params.incomingProtocol)
  const cumulative = isCumulativePromptProtocol(params.upstreamProtocol)
  const accUsage = emptyIrUsage()
  const rawEvents = parser(params.body, {
    model: params.model,
    signal: params.signal,
    stallMs: params.stallMs,
    onCacheSignal: params.onCacheSignal,
    // Fail-closed: only declared request tool names may be recovered from plain-text markup.
    allowedToolNames: params.allowedToolNames ?? new Set<string>()
  })
  const trackedEvents = (async function* (): AsyncGenerator<ModelFabricStreamEvent> {
    try {
      for await (const ev of redactStreamErrors(rawEvents, params.redactSecrets ?? [])) {
        if ((ev.kind === 'stream_start' || ev.kind === 'usage_delta' || ev.kind === 'stream_end') && ev.usage) {
          mergeStreamUsage(accUsage, ev.usage, cumulative)
        }
        yield ev
      }
    } finally {
      if (hasAnyIrUsage(accUsage)) {
        params.onUsageSnapshot?.({ ...accUsage })
      }
    }
  })()
  return emitter(trackedEvents, params.writeText, {
    model: params.model,
    customToolNames: params.customToolNames,
    toolGroups: params.toolGroups,
    onThoughtSignature: params.onThoughtSignature
  })
}
