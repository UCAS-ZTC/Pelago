// Streaming SSE parser: Gemini `:streamGenerateContent?alt=sse` -> canonical stream IR events.
import { extractGeminiUsage, mapGeminiFinishReason } from './model-fabric-gemini-response-codec'
import { emptyIrUsage, isJsonRecord, type ModelFabricIrStopReason } from './model-fabric-ir-types'
import { applySseRunawayToolArgsBreaker } from './model-fabric-sse-runaway-breaker'
import {
  buildMalformedSseErrorEvent,
  buildStreamEndEvent,
  iterateSseEvents
} from './model-fabric-sse-usage'
import {
  mergeStreamUsage,
  type ModelFabricStreamEvent,
  type ModelFabricStreamParserOptions
} from './model-fabric-stream-ir-types'

async function* parseRawGeminiSseStream(
  body: ReadableStream<Uint8Array>,
  options: ModelFabricStreamParserOptions
): AsyncGenerator<ModelFabricStreamEvent> {
  const usage = emptyIrUsage()
  let started = false
  let thinkingKey: string | null = null
  let thinkingSig: string | undefined
  let textKey: string | null = null
  let textSig: string | undefined
  let blockSeq = 0
  let callSeq = 0
  let sawToolCall = false
  let sawFinishReason = false
  let sawOutput = false
  let malformedEventCount = 0
  let stopReason: ModelFabricIrStopReason = 'end_turn'
  let respId = `gem_${Date.now()}`
  let respModel = options.model

  for await (const evt of iterateSseEvents(body, {
    signal: options.signal,
    stallMs: options.stallMs
  })) {
    const trimmed = evt.data.trim()
    if (!trimmed || trimmed === '[DONE]') {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      malformedEventCount += 1
      continue
    }
    if (!isJsonRecord(parsed)) {
      malformedEventCount += 1
      continue
    }
    // Gemini can emit in-band error JSON inside HTTP 200 SSE streams.
    if (isJsonRecord(parsed.error)) {
      const message =
        typeof parsed.error.message === 'string' && parsed.error.message
          ? parsed.error.message
          : 'Gemini upstream stream error.'
      yield {
        kind: 'stream_error',
        message,
        ...(typeof parsed.error.code === 'number' ? { status: parsed.error.code } : {}),
        ...(typeof parsed.error.status === 'string' ? { code: parsed.error.status } : {})
      }
      return
    }
    if (typeof parsed.responseId === 'string' && parsed.responseId) {
      respId = parsed.responseId
    }
    if (typeof parsed.modelVersion === 'string' && parsed.modelVersion) {
      respModel = parsed.modelVersion
    }
    const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : []
    const first = isJsonRecord(candidates[0]) ? candidates[0] : null
    if (!started && (first || parsed.usageMetadata)) {
      started = true
      yield { kind: 'stream_start', id: respId, model: respModel }
    }
    if (parsed.usageMetadata) {
      const sample = extractGeminiUsage(parsed.usageMetadata)
      mergeStreamUsage(usage, sample, true)
      yield { kind: 'usage_delta', usage: sample, cumulativePrompt: true }
    }
    if (!first) {
      const feedback = isJsonRecord(parsed.promptFeedback) ? parsed.promptFeedback : null
      if (feedback && typeof feedback.blockReason === 'string' && feedback.blockReason) {
        stopReason = 'content_filter'
        sawFinishReason = true
      }
      continue
    }
    const content = isJsonRecord(first.content) ? first.content : null
    const parts = content && Array.isArray(content.parts) ? content.parts : []
    for (const part of parts) {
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
        sawOutput = true
        if (textKey) {
          yield {
            kind: 'block_stop',
            blockKey: textKey,
            ...(textSig ? { thoughtSignature: textSig } : {})
          }
          textKey = null
          textSig = undefined
        }
        if (!thinkingKey) {
          thinkingKey = `gem:th:${blockSeq++}`
          yield { kind: 'block_start', blockKey: thinkingKey, blockKind: 'thinking' }
        }
        if (typeof part.text === 'string' && part.text) {
          yield {
            kind: 'block_delta',
            blockKey: thinkingKey,
            deltaType: 'thinking',
            text: part.text
          }
        }
        if (sig) {
          thinkingSig = sig
        }
      } else if (typeof part.text === 'string' && (part.text.length > 0 || sig !== undefined)) {
        sawOutput = true
        if (thinkingKey) {
          yield {
            kind: 'block_stop',
            blockKey: thinkingKey,
            ...(thinkingSig ? { signature: thinkingSig, signedBy: 'gemini' } : {})
          }
          thinkingKey = null
          thinkingSig = undefined
        }
        if (!textKey) {
          textKey = `gem:tx:${blockSeq++}`
          yield { kind: 'block_start', blockKey: textKey, blockKind: 'text' }
        }
        if (part.text.length > 0) {
          yield { kind: 'block_delta', blockKey: textKey, deltaType: 'text', text: part.text }
        }
        if (sig) {
          textSig = sig
        }
      } else if (isJsonRecord(part.functionCall ?? part.function_call)) {
        const rawCall = part.functionCall ?? part.function_call
        if (isJsonRecord(rawCall) && typeof rawCall.name === 'string' && rawCall.name) {
          if (thinkingKey) {
            yield {
              kind: 'block_stop',
              blockKey: thinkingKey,
              ...(thinkingSig ? { signature: thinkingSig, signedBy: 'gemini' } : {})
            }
            thinkingKey = null
            thinkingSig = undefined
          }
          if (textKey) {
            yield {
              kind: 'block_stop',
              blockKey: textKey,
              ...(textSig ? { thoughtSignature: textSig } : {})
            }
            textKey = null
            textSig = undefined
          }
          sawToolCall = true
          sawOutput = true
          const callId =
            typeof rawCall.id === 'string' && rawCall.id
              ? rawCall.id
              : `call_gem_${respId}_${callSeq++}`
          const blockKey = `gem:fc:${blockSeq++}`
          const argsJson = JSON.stringify(isJsonRecord(rawCall.args) ? rawCall.args : {})
          yield {
            kind: 'block_start',
            blockKey,
            blockKind: 'tool_call',
            callId,
            name: rawCall.name,
            callKind: 'function'
          }
          yield { kind: 'block_delta', blockKey, deltaType: 'tool_args', text: argsJson }
          yield {
            kind: 'block_stop',
            blockKey,
            argsJson,
            ...(sig ? { thoughtSignature: sig } : {})
          }
        }
      } else if (sig !== undefined) {
        // Protobuf-JSON trailing signature-only part with default empty `text` omitted.
        if (thinkingKey) {
          yield {
            kind: 'block_stop',
            blockKey: thinkingKey,
            ...(thinkingSig ? { signature: thinkingSig, signedBy: 'gemini' } : {})
          }
          thinkingKey = null
          thinkingSig = undefined
        }
        if (!textKey) {
          textKey = `gem:tx:${blockSeq++}`
          yield { kind: 'block_start', blockKey: textKey, blockKind: 'text' }
        }
        textSig = sig
      }
    }
    if (
      typeof first.finishReason === 'string' &&
      first.finishReason.length > 0 &&
      first.finishReason !== 'FINISH_REASON_UNSPECIFIED'
    ) {
      sawFinishReason = true
      stopReason = mapGeminiFinishReason(first.finishReason, sawToolCall)
    }
  }

  if (malformedEventCount > 0 && !sawOutput) {
    yield buildMalformedSseErrorEvent(malformedEventCount)
    return
  }
  if (!started) {
    yield { kind: 'stream_start', id: respId, model: respModel }
  }
  if (thinkingKey) {
    yield {
      kind: 'block_stop',
      blockKey: thinkingKey,
      ...(thinkingSig ? { signature: thinkingSig, signedBy: 'gemini' } : {})
    }
  }
  if (textKey) {
    yield {
      kind: 'block_stop',
      blockKey: textKey,
      ...(textSig ? { thoughtSignature: textSig } : {})
    }
  }
  const finalStop: ModelFabricIrStopReason = sawFinishReason
    ? stopReason === 'end_turn' && sawToolCall
      ? 'tool_use'
      : stopReason
    : 'incomplete'
  yield buildStreamEndEvent(finalStop, { ...usage }, malformedEventCount)
}

export async function* parseGeminiSseStream(
  body: ReadableStream<Uint8Array>,
  options: ModelFabricStreamParserOptions
): AsyncGenerator<ModelFabricStreamEvent> {
  yield* applySseRunawayToolArgsBreaker(parseRawGeminiSseStream(body, options))
}
