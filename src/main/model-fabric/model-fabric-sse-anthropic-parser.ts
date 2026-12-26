// Streaming SSE parser: Anthropic Messages SSE -> canonical ModelFabricStreamEvent sequence.
import {
  extractAnthropicUsage,
  mapAnthropicStopReason
} from './model-fabric-anthropic-response-codec'
import { extractAnthropicCacheSignal } from './model-fabric-cache-signal'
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

const MAX_SIGNATURE_CHARS = 256 * 1024
const MAX_OPEN_BLOCKS = 256

type OpenAnthropicBlock = {
  blockKey: string
  blockKind: 'thinking' | 'text' | 'tool_call'
  signature: string
  initialInputJson?: string
  sawInputDelta: boolean
  sealed?: Record<string, unknown>
}

function buildCloseEvents(open: OpenAnthropicBlock): ModelFabricStreamEvent[] {
  const events: ModelFabricStreamEvent[] = []
  if (open.blockKind === 'tool_call' && !open.sawInputDelta && open.initialInputJson) {
    events.push({ kind: 'block_delta', blockKey: open.blockKey, deltaType: 'tool_args', text: open.initialInputJson })
  }
  events.push({
    kind: 'block_stop',
    blockKey: open.blockKey,
    ...(open.signature ? { signature: open.signature, signedBy: 'anthropic' } : {}),
    ...(open.sealed ? { sealed: open.sealed, sealedBy: 'anthropic' } : {})
  })
  return events
}

async function* parseRawAnthropicSseStream(
  body: ReadableStream<Uint8Array>,
  options: ModelFabricStreamParserOptions
): AsyncGenerator<ModelFabricStreamEvent> {
  const usage = emptyIrUsage()
  const openBlocks = new Map<number, OpenAnthropicBlock>()
  let started = false
  let sawToolCall = false
  let sawStopReason = false
  let sawOutput = false
  let malformedEventCount = 0
  let blockSeq = 0
  let stopReason: ModelFabricIrStopReason = 'end_turn'
  let msgId = `msg_${Date.now()}`
  let msgModel = options.model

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
    const type = typeof parsed.type === 'string' ? parsed.type : evt.event
    if (type === 'error') {
      const errObj = isJsonRecord(parsed.error) ? parsed.error : parsed
      const message =
        typeof errObj.message === 'string' && errObj.message
          ? errObj.message
          : 'Anthropic upstream stream error.'
      yield {
        kind: 'stream_error',
        message,
        ...(typeof errObj.type === 'string' ? { code: errObj.type } : {})
      }
      return
    }
    if (type === 'message_start' && isJsonRecord(parsed.message)) {
      const msg = parsed.message
      if (typeof msg.id === 'string' && msg.id) {
        msgId = msg.id
      }
      if (typeof msg.model === 'string' && msg.model) {
        msgModel = msg.model
      }
      if (msg.usage) {
        mergeStreamUsage(usage, extractAnthropicUsage(msg.usage))
        const sig = extractAnthropicCacheSignal(msg.usage)
        if (sig) {
          options.onCacheSignal?.(sig)
        }
      }
      started = true
      yield { kind: 'stream_start', id: msgId, model: msgModel, usage: { ...usage } }
      continue
    }
    if (
      !started &&
      (type === 'content_block_start' || type === 'content_block_delta' || type === 'message_delta')
    ) {
      started = true
      yield { kind: 'stream_start', id: msgId, model: msgModel }
    }
    if (type === 'content_block_start' && isJsonRecord(parsed.content_block)) {
      const idx = typeof parsed.index === 'number' ? parsed.index : blockSeq
      const prior = openBlocks.get(idx)
      if (prior) {
        openBlocks.delete(idx)
        for (const ev of buildCloseEvents(prior)) {
          yield ev
        }
      } else if (openBlocks.size >= MAX_OPEN_BLOCKS) {
        continue
      }
      const block = parsed.content_block
      const blockKey = `anth:${idx}:${blockSeq++}`
      if (block.type === 'thinking') {
        sawOutput = true
        const rawSig = typeof block.signature === 'string' ? block.signature : ''
        openBlocks.set(idx, {
          blockKey,
          blockKind: 'thinking',
          signature: rawSig.slice(0, MAX_SIGNATURE_CHARS),
          sawInputDelta: false
        })
        yield { kind: 'block_start', blockKey, blockKind: 'thinking' }
        if (typeof block.thinking === 'string' && block.thinking) {
          yield { kind: 'block_delta', blockKey, deltaType: 'thinking', text: block.thinking }
        }
      } else if (block.type === 'redacted_thinking') {
        sawOutput = true
        openBlocks.set(idx, {
          blockKey,
          blockKind: 'thinking',
          signature: '',
          sawInputDelta: false,
          sealed: { ...block }
        })
        yield { kind: 'block_start', blockKey, blockKind: 'thinking' }
      } else if (block.type === 'text') {
        sawOutput = true
        openBlocks.set(idx, { blockKey, blockKind: 'text', signature: '', sawInputDelta: false })
        yield { kind: 'block_start', blockKey, blockKind: 'text' }
        if (typeof block.text === 'string' && block.text) {
          yield { kind: 'block_delta', blockKey, deltaType: 'text', text: block.text }
        }
      } else if (block.type === 'tool_use' && typeof block.name === 'string' && block.name) {
        sawToolCall = true
        sawOutput = true
        const callId = typeof block.id === 'string' && block.id ? block.id : `toolu_${blockSeq}`
        const hasInitInput = isJsonRecord(block.input) && Object.keys(block.input).length > 0
        openBlocks.set(idx, {
          blockKey,
          blockKind: 'tool_call',
          signature: '',
          sawInputDelta: false,
          ...(hasInitInput ? { initialInputJson: JSON.stringify(block.input) } : {})
        })
        yield {
          kind: 'block_start',
          blockKey,
          blockKind: 'tool_call',
          callId,
          name: block.name,
          callKind: 'function'
        }
      }
      continue
    }
    if (type === 'content_block_delta' && isJsonRecord(parsed.delta)) {
      const idx = typeof parsed.index === 'number' ? parsed.index : 0
      const open = openBlocks.get(idx)
      if (!open) {
        continue
      }
      const delta = parsed.delta
      if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        yield { kind: 'block_delta', blockKey: open.blockKey, deltaType: 'text', text: delta.text }
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
        yield { kind: 'block_delta', blockKey: open.blockKey, deltaType: 'thinking', text: delta.thinking }
      } else if (delta.type === 'signature_delta' && typeof delta.signature === 'string' && delta.signature) {
        const remaining = MAX_SIGNATURE_CHARS - open.signature.length
        if (remaining > 0) { open.signature += delta.signature.slice(0, remaining) }
        yield { kind: 'block_delta', blockKey: open.blockKey, deltaType: 'thinking_signature', text: delta.signature }
      } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string' && delta.partial_json) {
        open.sawInputDelta = true
        yield { kind: 'block_delta', blockKey: open.blockKey, deltaType: 'tool_args', text: delta.partial_json }
      }
      continue
    }
    if (type === 'content_block_stop') {
      const idx = typeof parsed.index === 'number' ? parsed.index : 0
      const open = openBlocks.get(idx)
      if (open) {
        openBlocks.delete(idx)
        for (const ev of buildCloseEvents(open)) {
          yield ev
        }
      }
      continue
    }
    if (type === 'message_delta') {
      if (
        isJsonRecord(parsed.delta) &&
        typeof parsed.delta.stop_reason === 'string' &&
        parsed.delta.stop_reason
      ) {
        stopReason = mapAnthropicStopReason(parsed.delta.stop_reason)
        sawStopReason = true
      }
      if (parsed.usage) {
        const sample = extractAnthropicUsage(parsed.usage)
        mergeStreamUsage(usage, sample)
        const sig = extractAnthropicCacheSignal(parsed.usage)
        if (sig) {
          options.onCacheSignal?.(sig)
        }
        yield { kind: 'usage_delta', usage: sample }
      }
      continue
    }
    if (type === 'message_stop') {
      if (malformedEventCount > 0 && !sawOutput) {
        yield buildMalformedSseErrorEvent(malformedEventCount)
        return
      }
      if (!started) {
        yield { kind: 'stream_start', id: msgId, model: msgModel }
      }
      for (const open of openBlocks.values()) {
        yield* buildCloseEvents(open)
      }
      openBlocks.clear()
      const finalStop = stopReason === 'end_turn' && sawToolCall ? 'tool_use' : stopReason
      yield buildStreamEndEvent(finalStop, { ...usage }, malformedEventCount)
      return
    }
  }

  if (malformedEventCount > 0 && !sawOutput) {
    yield buildMalformedSseErrorEvent(malformedEventCount)
    return
  }
  if (!started) {
    yield { kind: 'stream_start', id: msgId, model: msgModel }
  }
  for (const open of openBlocks.values()) {
    yield* buildCloseEvents(open)
  }
  const finalStop: ModelFabricIrStopReason = sawStopReason
    ? stopReason === 'end_turn' && sawToolCall
      ? 'tool_use'
      : stopReason
    : 'incomplete'
  yield buildStreamEndEvent(finalStop, { ...usage }, malformedEventCount)
}

export async function* parseAnthropicSseStream(
  body: ReadableStream<Uint8Array>,
  options: ModelFabricStreamParserOptions
): AsyncGenerator<ModelFabricStreamEvent> {
  yield* applySseRunawayToolArgsBreaker(parseRawAnthropicSseStream(body, options))
}
