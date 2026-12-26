// Streaming SSE parser: OpenAI Chat Completions SSE -> canonical ModelFabricStreamEvent sequence.
import { emptyIrUsage, isJsonRecord, type ModelFabricIrStopReason } from './model-fabric-ir-types'
import { extractOpenAiUsage, mapOpenAiFinishReason } from './model-fabric-openai-response-codec'
import {
  buildMalformedSseErrorEvent,
  buildStreamEndEvent,
  iterateSseEvents
} from './model-fabric-sse-usage'
import { applyOpenAiChatSseToolRecovery } from './model-fabric-sse-tool-recovery'
import {
  mergeStreamUsage,
  type ModelFabricStreamEvent,
  type ModelFabricStreamParserOptions
} from './model-fabric-stream-ir-types'

const MAX_TOOL_NAME_CHARS = 256
const MAX_BUFFERED_ARG_CHARS = 1024 * 1024
const MAX_TOOLS = 256

type PendingChatTool = {
  blockKey: string
  callId: string
  explicitId: boolean
  name: string
  started: boolean
  bufferedArgs: string[]
  bufferedChars: number
}

function buildStartEvents(entry: PendingChatTool): ModelFabricStreamEvent[] {
  entry.started = true
  const out: ModelFabricStreamEvent[] = [
    { kind: 'block_start', blockKey: entry.blockKey, blockKind: 'tool_call', callId: entry.callId, name: entry.name, callKind: 'function' }
  ]
  for (const buffered of entry.bufferedArgs) {
    out.push({ kind: 'block_delta', blockKey: entry.blockKey, deltaType: 'tool_args', text: buffered })
  }
  entry.bufferedArgs = []
  entry.bufferedChars = 0
  return out
}

async function* parseRawOpenAiChatSseStream(
  body: ReadableStream<Uint8Array>,
  options: ModelFabricStreamParserOptions
): AsyncGenerator<ModelFabricStreamEvent> {
  const usage = emptyIrUsage()
  const tools = new Map<string, PendingChatTool>()
  const indexToKey = new Map<number, string>()
  let lastToolKey: string | null = null
  let started = false
  let thinkingKey: string | null = null
  let textKey: string | null = null
  let blockSeq = 0
  let sawToolCall = false
  let sawTerminal = false
  let sawOutput = false
  let malformedEventCount = 0
  let stopReason: ModelFabricIrStopReason = 'end_turn'
  let streamId = `chatcmpl_${Date.now()}`
  let streamModel = options.model

  const flushUnstartedBefore = (stopAtKey?: string): ModelFabricStreamEvent[] => {
    const out: ModelFabricStreamEvent[] = []
    for (const [k, entry] of tools) {
      if (k === stopAtKey) {
        break
      }
      if (!entry.started && entry.name) {
        sawToolCall = true
        out.push(...buildStartEvents(entry))
      }
    }
    return out
  }

  for await (const evt of iterateSseEvents(body, {
    signal: options.signal,
    stallMs: options.stallMs
  })) {
    const trimmed = evt.data.trim()
    if (!trimmed) {
      continue
    }
    if (trimmed === '[DONE]') {
      sawTerminal = true
      break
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
    if (isJsonRecord(parsed.error)) {
      const msg =
        typeof parsed.error.message === 'string' && parsed.error.message
          ? parsed.error.message
          : 'OpenAI Chat upstream stream error.'
      yield {
        kind: 'stream_error',
        message: msg,
        ...(typeof parsed.error.code === 'string' ? { code: parsed.error.code } : {})
      }
      return
    }
    if (typeof parsed.id === 'string' && parsed.id) {
      streamId = parsed.id
    }
    if (typeof parsed.model === 'string' && parsed.model) {
      streamModel = parsed.model
    }
    const choices = Array.isArray(parsed.choices) ? parsed.choices : []
    const choice = isJsonRecord(choices[0]) ? choices[0] : null
    if (!started && (choice || parsed.usage)) {
      started = true
      yield { kind: 'stream_start', id: streamId, model: streamModel }
    }
    if (parsed.usage) {
      const sample = extractOpenAiUsage(parsed.usage)
      mergeStreamUsage(usage, sample, true)
      yield { kind: 'usage_delta', usage: sample, cumulativePrompt: true }
    }
    if (!choice) {
      continue
    }
    const delta = isJsonRecord(choice.delta) ? choice.delta : null
    if (delta) {
      const reasoning =
        typeof delta.reasoning_content === 'string' && delta.reasoning_content
          ? delta.reasoning_content
          : typeof delta.reasoning === 'string' && delta.reasoning
            ? delta.reasoning
            : ''
      if (reasoning) {
        sawOutput = true
        yield* flushUnstartedBefore()
        if (textKey) {
          yield { kind: 'block_stop', blockKey: textKey }
          textKey = null
        }
        if (!thinkingKey) {
          thinkingKey = `chat:th:${blockSeq++}`
          yield { kind: 'block_start', blockKey: thinkingKey, blockKind: 'thinking' }
        }
        yield { kind: 'block_delta', blockKey: thinkingKey, deltaType: 'thinking', text: reasoning }
      }
      if (typeof delta.content === 'string' && delta.content) {
        sawOutput = true
        yield* flushUnstartedBefore()
        if (thinkingKey) {
          yield { kind: 'block_stop', blockKey: thinkingKey }
          thinkingKey = null
        }
        if (!textKey) {
          textKey = `chat:tx:${blockSeq++}`
          yield { kind: 'block_start', blockKey: textKey, blockKind: 'text' }
        }
        yield { kind: 'block_delta', blockKey: textKey, deltaType: 'text', text: delta.content }
      }
      if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
        sawOutput = true
        if (thinkingKey) {
          yield { kind: 'block_stop', blockKey: thinkingKey }
          thinkingKey = null
        }
        if (textKey) {
          yield { kind: 'block_stop', blockKey: textKey }
          textKey = null
        }
        for (const rawCall of delta.tool_calls) {
          if (!isJsonRecord(rawCall)) {
            continue
          }
          const rawId = typeof rawCall.id === 'string' && rawCall.id ? rawCall.id : ''
          const callIndex = typeof rawCall.index === 'number' ? rawCall.index : null
          let entryKey =
            callIndex !== null
              ? indexToKey.get(callIndex)
              : rawId
                ? `id:${rawId}`
                : (lastToolKey ?? undefined)
          let entry = entryKey ? tools.get(entryKey) : undefined
          if (entry && rawId && entry.explicitId && entry.callId !== rawId) {
            entry = undefined
            entryKey = undefined
          }
          if (!entry) {
            if (tools.size >= MAX_TOOLS) {
              continue
            }
            const seq = blockSeq++
            entryKey = callIndex === null && rawId ? `id:${rawId}` : `tc:${seq}`
            entry = {
              blockKey: `chat:tc:${seq}`,
              callId: rawId || `call_${streamId}_${tools.size}`,
              explicitId: Boolean(rawId),
              name: '',
              started: false,
              bufferedArgs: [],
              bufferedChars: 0
            }
            tools.set(entryKey, entry)
            if (callIndex !== null) {
              indexToKey.set(callIndex, entryKey)
            }
          } else if (rawId && !entry.explicitId) {
            entry.callId = rawId
            entry.explicitId = true
          }
          lastToolKey = entryKey!
          const fn = isJsonRecord(rawCall.function) ? rawCall.function : null
          if (fn && typeof fn.name === 'string' && fn.name) {
            const left = MAX_TOOL_NAME_CHARS - entry.name.length
            if (left > 0) {
              entry.name += fn.name.slice(0, left)
            }
          }
          const argPart =
            fn && typeof fn.arguments === 'string'
              ? fn.arguments
              : fn && isJsonRecord(fn.arguments)
                ? JSON.stringify(fn.arguments)
                : ''
          if (
            !entry.started &&
            entry.name &&
            (argPart.length > 0 || entry.bufferedArgs.length > 0)
          ) {
            yield* flushUnstartedBefore(entryKey)
            sawToolCall = true
            yield* buildStartEvents(entry)
          }
          if (argPart) {
            if (entry.started) {
              yield { kind: 'block_delta', blockKey: entry.blockKey, deltaType: 'tool_args', text: argPart }
            } else if (entry.bufferedChars + argPart.length <= MAX_BUFFERED_ARG_CHARS) {
              entry.bufferedArgs.push(argPart)
              entry.bufferedChars += argPart.length
            }
          }
        }
      }
    }
    if (typeof choice.finish_reason === 'string' && choice.finish_reason.length > 0) {
      sawTerminal = true
      stopReason = mapOpenAiFinishReason(choice.finish_reason)
      yield* flushUnstartedBefore()
    }
  }

  if (malformedEventCount > 0 && !sawOutput) {
    yield buildMalformedSseErrorEvent(malformedEventCount)
    return
  }
  if (!started) {
    yield { kind: 'stream_start', id: streamId, model: streamModel }
  }
  if (thinkingKey) {
    yield { kind: 'block_stop', blockKey: thinkingKey }
  }
  if (textKey) {
    yield { kind: 'block_stop', blockKey: textKey }
  }
  for (const entry of tools.values()) {
    if (!entry.started) {
      if (!entry.name) {
        continue
      }
      sawToolCall = true
      yield* buildStartEvents(entry)
    }
    yield { kind: 'block_stop', blockKey: entry.blockKey }
  }
  const finalStop: ModelFabricIrStopReason = sawTerminal
    ? stopReason === 'end_turn' && sawToolCall
      ? 'tool_use'
      : stopReason
    : 'incomplete'
  yield buildStreamEndEvent(finalStop, { ...usage }, malformedEventCount)
}

export async function* parseOpenAiChatSseStream(
  body: ReadableStream<Uint8Array>,
  options: ModelFabricStreamParserOptions
): AsyncGenerator<ModelFabricStreamEvent> {
  yield* applyOpenAiChatSseToolRecovery(parseRawOpenAiChatSseStream(body, options), {
    allowedToolNames: options.allowedToolNames
  })
}
