// Unified 4x4 hub-and-spoke protocol bridge for requests, responses, and SSE streaming.
import { redactSecretsFromText } from './model-fabric-auth-headers'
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
import type {
  ModelFabricIrRequest,
  ModelFabricIrResponse,
  ModelFabricIrUsage
} from './model-fabric-ir-types'
import {
  encodeIrToOpenAiChatRequest,
  parseOpenAiChatRequestToIr
} from './model-fabric-openai-request-codec'
import {
  encodeIrToOpenAiChatResponse,
  parseOpenAiChatResponseToIr
} from './model-fabric-openai-response-codec'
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
import type {
  ModelFabricStreamEmitterFn,
  ModelFabricStreamEvent,
  ModelFabricStreamParserFn,
  ModelFabricStreamWriteFn
} from './model-fabric-stream-ir-types'

export function parseRequestToIr(
  protocol: ModelFabricProtocol,
  body: Record<string, unknown>,
  options: { modelHint: string; stream: boolean }
): ModelFabricIrRequest {
  switch (protocol) {
    case 'anthropic-messages':
      return parseAnthropicRequestToIr(body)
    case 'openai-chat':
      return parseOpenAiChatRequestToIr(body)
    case 'openai-responses':
      return parseOpenAiResponsesRequestToIr(body)
    case 'gemini':
      return parseGeminiRequestToIr(body, options.modelHint, options.stream)
  }
}

export function encodeIrForProtocol(
  protocol: ModelFabricProtocol,
  ir: ModelFabricIrRequest,
  targetModel: string,
  options: { resolveThoughtSignature?: (callId: string) => string | undefined } = {}
): Record<string, unknown> {
  switch (protocol) {
    case 'anthropic-messages':
      return encodeIrToAnthropicRequest(ir, targetModel)
    case 'openai-chat':
      return encodeIrToOpenAiChatRequest(ir, targetModel)
    case 'openai-responses':
      return encodeIrToOpenAiResponsesRequest(ir, targetModel)
    case 'gemini':
      return encodeIrToGeminiRequest(ir, {
        resolveThoughtSignature: options.resolveThoughtSignature
      })
  }
}

export function parseResponseToIr(
  protocol: ModelFabricProtocol,
  body: Record<string, unknown>,
  fallbackModel: string
): ModelFabricIrResponse {
  switch (protocol) {
    case 'anthropic-messages':
      return parseAnthropicResponseToIr(body)
    case 'openai-chat':
      return parseOpenAiChatResponseToIr(body)
    case 'openai-responses':
      return parseOpenAiResponsesResponseToIr(body)
    case 'gemini':
      return parseGeminiResponseToIr(body, fallbackModel)
  }
}

export function encodeIrResponseForProtocol(
  protocol: ModelFabricProtocol,
  ir: ModelFabricIrResponse,
  options: { customToolNames?: ReadonlySet<string> } = {}
): Record<string, unknown> {
  switch (protocol) {
    case 'anthropic-messages':
      return encodeIrToAnthropicResponse(ir)
    case 'openai-chat':
      return encodeIrToOpenAiChatResponse(ir)
    case 'openai-responses':
      return encodeIrToOpenAiResponsesResponse(ir, options.customToolNames)
    case 'gemini':
      return encodeIrToGeminiResponse(ir)
  }
}

export function resolveCrossProtocolUpstreamUrl(
  baseUrl: string,
  upstreamProtocol: ModelFabricProtocol,
  targetModel: string,
  wantStream: boolean
): string {
  switch (upstreamProtocol) {
    case 'anthropic-messages':
      return joinProviderEndpoint(baseUrl, 'anthropic-messages')
    case 'openai-chat':
      return joinProviderEndpoint(baseUrl, 'chat-completions')
    case 'openai-responses':
      return joinProviderEndpoint(baseUrl, 'responses')
    case 'gemini':
      return joinGeminiActionEndpoint(
        baseUrl,
        targetModel,
        wantStream ? 'streamGenerateContent' : 'generateContent'
      )
  }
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
  switch (protocol) {
    case 'anthropic-messages':
      return parseAnthropicSseStream
    case 'openai-chat':
      return parseOpenAiChatSseStream
    case 'openai-responses':
      return parseOpenAiResponsesSseStream
    case 'gemini':
      return parseGeminiSseStream
  }
}

function getStreamEmitter(protocol: ModelFabricProtocol): ModelFabricStreamEmitterFn {
  switch (protocol) {
    case 'anthropic-messages':
      return emitAnthropicSseStream
    case 'openai-chat':
      return emitOpenAiChatSseStream
    case 'openai-responses':
      return emitOpenAiResponsesSseStream
    case 'gemini':
      return emitGeminiSseStream
  }
}

export async function* redactStreamErrors(
  events: AsyncIterable<ModelFabricStreamEvent>,
  secrets: readonly string[]
): AsyncGenerator<ModelFabricStreamEvent> {
  try {
    for await (const ev of events) {
      yield ev.kind === 'stream_error'
        ? { ...ev, message: redactSecretsFromText(ev.message, secrets) }
        : ev
    }
  } catch (error) {
    if (error instanceof Error) {
      const safeMsg = redactSecretsFromText(error.message, secrets)
      if (safeMsg !== error.message) {
        const wrapped = new Error(safeMsg)
        wrapped.name = error.name
        throw wrapped
      }
    }
    throw error
  }
}

export async function* irResponseToStreamEvents(
  ir: ModelFabricIrResponse
): AsyncGenerator<ModelFabricStreamEvent> {
  yield { kind: 'stream_start', id: ir.id, model: ir.model, usage: ir.usage }
  let seq = 0
  for (const part of ir.parts) {
    const blockKey = `syn:${seq++}`
    if (part.kind === 'thinking') {
      yield { kind: 'block_start', blockKey, blockKind: 'thinking', itemId: part.itemId }
      if (part.text) {
        yield { kind: 'block_delta', blockKey, deltaType: 'thinking', text: part.text }
      }
      yield {
        kind: 'block_stop',
        blockKey,
        ...(part.signature ? { signature: part.signature, signedBy: part.signedBy } : {}),
        ...(part.sealed ? { sealed: part.sealed, sealedBy: part.sealedBy } : {})
      }
    } else if (part.kind === 'text') {
      yield { kind: 'block_start', blockKey, blockKind: 'text', phase: part.phase }
      if (part.text) {
        yield { kind: 'block_delta', blockKey, deltaType: 'text', text: part.text }
      }
      yield {
        kind: 'block_stop',
        blockKey,
        ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {})
      }
    } else if (part.kind === 'tool_call') {
      const callKind = part.callKind === 'custom' ? 'custom' : 'function'
      yield {
        kind: 'block_start',
        blockKey,
        blockKind: 'tool_call',
        callId: part.id,
        itemId: part.itemId,
        name: part.name,
        callKind
      }
      if (part.argsJson) {
        yield { kind: 'block_delta', blockKey, deltaType: 'tool_args', text: part.argsJson }
      }
      yield {
        kind: 'block_stop',
        blockKey,
        argsJson: part.argsJson,
        ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {})
      }
    }
  }
  yield { kind: 'stream_end', stopReason: ir.stopReason, usage: ir.usage }
}

/** Synthesizes a dialect-native SSE stream when a cross-protocol upstream returns JSON for `stream: true`. */
export async function emitIrResponseAsSse(params: {
  incomingProtocol: ModelFabricProtocol
  response: ModelFabricIrResponse
  writeText: ModelFabricStreamWriteFn
  model: string
  customToolNames?: ReadonlySet<string>
  onThoughtSignature?: (callId: string, signature: string) => void
}): Promise<ModelFabricIrUsage> {
  const emitter = getStreamEmitter(params.incomingProtocol)
  return emitter(irResponseToStreamEvents(params.response), params.writeText, {
    model: params.model,
    customToolNames: params.customToolNames,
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
  redactSecrets?: readonly string[]
  onThoughtSignature?: (callId: string, signature: string) => void
  onCacheSignal?: (signal: ModelFabricCacheSignal) => void
}): Promise<ModelFabricIrUsage> {
  const parser = getStreamParser(params.upstreamProtocol)
  const emitter = getStreamEmitter(params.incomingProtocol)
  const rawEvents = parser(params.body, {
    model: params.model,
    signal: params.signal,
    stallMs: params.stallMs,
    onCacheSignal: params.onCacheSignal
  })
  const events = redactStreamErrors(rawEvents, params.redactSecrets ?? [])
  return emitter(events, params.writeText, {
    model: params.model,
    customToolNames: params.customToolNames,
    onThoughtSignature: params.onThoughtSignature
  })
}
