// Streaming SSE parser: OpenAI Responses SSE (`/v1/responses`) -> canonical stream IR events.
import { emptyIrUsage, isJsonRecord, type ModelFabricIrStopReason } from './model-fabric-ir-types'
import { extractOpenAiUsage } from './model-fabric-openai-response-codec'
import {
  extractResponsesReasoningParts,
  extractResponsesTextContent,
  mapResponsesStatusToStopReason
} from './model-fabric-responses-response-codec'
import {
  applySseRunawayToolArgsBreaker,
  buildRunawayToolArgsErrorEvent,
  RunawayToolArgsBreaker
} from './model-fabric-sse-runaway-breaker'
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

const MAX_OPEN_ITEMS = 256
const MAX_CUSTOM_INPUT_CHARS = 16 * 1024 * 1024

type OpenResponsesItem = {
  blockKey: string
  blockKind: 'thinking' | 'text' | 'tool_call'
  outIdx: number
  callKind?: 'function' | 'custom'
  sawDelta: boolean
  customChunks: string[]
  customChars: number
}

const DELTA_TYPE_BY_EVENT: Readonly<Record<string, 'thinking' | 'text' | 'tool_args'>> = {
  'response.reasoning_summary_text.delta': 'thinking',
  'response.reasoning_text.delta': 'thinking',
  'response.output_text.delta': 'text',
  'response.refusal.delta': 'text',
  'response.function_call_arguments.delta': 'tool_args'
}

function flushOpenItem(open: OpenResponsesItem): ModelFabricStreamEvent[] {
  const out: ModelFabricStreamEvent[] = []
  if (open.callKind === 'custom' && open.customChunks.length > 0) {
    out.push({
      kind: 'block_delta',
      blockKey: open.blockKey,
      deltaType: 'tool_args',
      text: JSON.stringify({ input: open.customChunks.join('') })
    })
  }
  out.push({ kind: 'block_stop', blockKey: open.blockKey })
  return out
}

async function* parseRawOpenAiResponsesSseStream(
  body: ReadableStream<Uint8Array>,
  options: ModelFabricStreamParserOptions
): AsyncGenerator<ModelFabricStreamEvent> {
  const usage = emptyIrUsage()
  const items = new Map<string, OpenResponsesItem>()
  const indexToKey = new Map<number, string>()
  const customBreaker = new RunawayToolArgsBreaker()
  let started = false
  let sawToolCall = false
  let sawOutput = false
  let malformedEventCount = 0
  let blockSeq = 0
  let respId = `resp_${Date.now()}`
  let respModel = options.model

  const resolveItem = (parsed: Record<string, unknown>): OpenResponsesItem | undefined => {
    if (typeof parsed.item_id === 'string' && items.has(parsed.item_id)) {
      return items.get(parsed.item_id)
    }
    if (typeof parsed.output_index === 'number') {
      const k = indexToKey.get(parsed.output_index)
      if (k) {
        return items.get(k)
      }
    }
    return undefined
  }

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
    if (type === 'error' || type === 'response.failed') {
      const respObj = isJsonRecord(parsed.response) ? parsed.response : null
      const errObj = isJsonRecord(parsed.error)
        ? parsed.error
        : respObj && isJsonRecord(respObj.error)
          ? respObj.error
          : parsed
      yield {
        kind: 'stream_error',
        message:
          typeof errObj.message === 'string' && errObj.message
            ? errObj.message
            : 'OpenAI Responses upstream stream failed.',
        ...(typeof errObj.code === 'string' ? { code: errObj.code } : {})
      }
      return
    }
    if (type === 'response.created' && isJsonRecord(parsed.response)) {
      if (typeof parsed.response.id === 'string' && parsed.response.id) {
        respId = parsed.response.id
      }
      if (typeof parsed.response.model === 'string' && parsed.response.model) {
        respModel = parsed.response.model
      }
      if (!started) {
        started = true
        yield { kind: 'stream_start', id: respId, model: respModel }
      }
      continue
    }
    if (!started && type.startsWith('response.output_')) {
      started = true
      yield { kind: 'stream_start', id: respId, model: respModel }
    }
    if (type === 'response.output_item.added' && isJsonRecord(parsed.item)) {
      const item = parsed.item
      const outIdx = typeof parsed.output_index === 'number' ? parsed.output_index : blockSeq
      const itemId = typeof item.id === 'string' && item.id ? item.id : `idx:${outIdx}`
      const prior = items.get(itemId)
      if (prior) {
        items.delete(itemId)
        for (const ev of flushOpenItem(prior)) {
          yield ev
        }
      } else if (items.size >= MAX_OPEN_ITEMS) {
        continue
      }
      const blockKey = `resp:${itemId}:${blockSeq++}`
      indexToKey.set(outIdx, itemId)
      const customChunks: string[] = []
      const base = { blockKey, outIdx, sawDelta: false, customChunks, customChars: 0 }
      if (item.type === 'reasoning') {
        sawOutput = true
        items.set(itemId, { ...base, blockKind: 'thinking' })
        yield { kind: 'block_start', blockKey, blockKind: 'thinking', itemId }
      } else if (item.type === 'message') {
        sawOutput = true
        const phase =
          item.phase === 'commentary' || item.phase === 'final_answer' ? item.phase : undefined
        items.set(itemId, { ...base, blockKind: 'text' })
        yield { kind: 'block_start', blockKey, blockKind: 'text', itemId, ...(phase ? { phase } : {}) }
      } else if (
        (item.type === 'function_call' || item.type === 'custom_tool_call') &&
        typeof item.name === 'string' &&
        item.name
      ) {
        sawToolCall = true
        sawOutput = true
        const callKind = item.type === 'custom_tool_call' ? 'custom' : 'function'
        const callId =
          typeof item.call_id === 'string' && item.call_id ? item.call_id : `call_${outIdx}`
        items.set(itemId, { ...base, blockKind: 'tool_call', callKind })
        if (callKind === 'custom') { customBreaker.register(blockKey, item.name) }
        yield { kind: 'block_start', blockKey, blockKind: 'tool_call', callId, itemId, name: item.name, callKind }
      }
      continue
    }
    const deltaType = DELTA_TYPE_BY_EVENT[type]
    if (deltaType && typeof parsed.delta === 'string' && parsed.delta) {
      const open = resolveItem(parsed)
      if (open) {
        sawOutput = true
        open.sawDelta = true
        yield { kind: 'block_delta', blockKey: open.blockKey, deltaType, text: parsed.delta }
      }
      continue
    }
    if (
      type === 'response.custom_tool_call_input.delta' &&
      typeof parsed.delta === 'string' &&
      parsed.delta
    ) {
      const open = resolveItem(parsed)
      if (open) {
        open.sawDelta = true
        const tripped = customBreaker.observe(open.blockKey, parsed.delta)
        if (tripped) {
          yield buildRunawayToolArgsErrorEvent(tripped.toolName, tripped.unit)
          return
        }
        if (open.customChars + parsed.delta.length <= MAX_CUSTOM_INPUT_CHARS) {
          open.customChunks.push(parsed.delta)
          open.customChars += parsed.delta.length
        }
      }
      continue
    }
    if (type === 'response.output_item.done' && isJsonRecord(parsed.item)) {
      const item = parsed.item
      const outIdx = typeof parsed.output_index === 'number' ? parsed.output_index : -1
      const byId = typeof item.id === 'string' && item.id && items.has(item.id) ? item.id : ''
      const resolvedKey = byId || (outIdx >= 0 ? (indexToKey.get(outIdx) ?? '') : '')
      const open = resolvedKey ? items.get(resolvedKey) : undefined
      if (!open) {
        continue
      }
      items.delete(resolvedKey)
      if (outIdx >= 0) {
        indexToKey.delete(outIdx)
      }
      indexToKey.delete(open.outIdx)
      if (open.blockKind === 'tool_call') {
        if (open.callKind === 'custom') {
          const tripped = customBreaker.checkFinal(open.blockKey)
          customBreaker.finish(open.blockKey)
          if (tripped) { yield buildRunawayToolArgsErrorEvent(tripped.toolName, tripped.unit); return }
          const raw = open.customChunks.length > 0 ? open.customChunks.join('') : typeof item.input === 'string' ? item.input : ''
          yield { kind: 'block_delta', blockKey: open.blockKey, deltaType: 'tool_args', text: JSON.stringify({ input: raw }) }
        } else if (!open.sawDelta && typeof item.arguments === 'string' && item.arguments) {
          yield { kind: 'block_delta', blockKey: open.blockKey, deltaType: 'tool_args', text: item.arguments }
        }
      } else if (!open.sawDelta && open.blockKind === 'thinking') {
        for (const part of extractResponsesReasoningParts(item)) {
          if (part.kind === 'thinking' && part.text) {
            yield { kind: 'block_delta', blockKey: open.blockKey, deltaType: 'thinking', text: part.text }
          }
        }
      } else if (!open.sawDelta && open.blockKind === 'text') {
        const text = extractResponsesTextContent(item.content)
        if (text) { yield { kind: 'block_delta', blockKey: open.blockKey, deltaType: 'text', text } }
      }
      const hasEnc = typeof item.encrypted_content === 'string' && item.encrypted_content.length > 0
      yield { kind: 'block_stop', blockKey: open.blockKey, ...(hasEnc ? { sealed: { ...item }, sealedBy: 'openai-responses' } : {}) }
      continue
    }
    if (type === 'response.completed' || type === 'response.incomplete') {
      if (malformedEventCount > 0 && !sawOutput) {
        yield buildMalformedSseErrorEvent(malformedEventCount)
        return
      }
      if (!started) {
        yield { kind: 'stream_start', id: respId, model: respModel }
      }
      const respObj = isJsonRecord(parsed.response) ? parsed.response : null
      if (respObj?.usage) {
        mergeStreamUsage(usage, extractOpenAiUsage(respObj.usage))
      }
      const stopReason: ModelFabricIrStopReason = mapResponsesStatusToStopReason(
        respObj?.status ?? (type === 'response.incomplete' ? 'incomplete' : 'completed'),
        respObj?.incomplete_details,
        sawToolCall
      )
      for (const open of items.values()) {
        yield* flushOpenItem(open)
      }
      items.clear()
      indexToKey.clear()
      yield buildStreamEndEvent(stopReason, { ...usage }, malformedEventCount)
      return
    }
  }

  if (malformedEventCount > 0 && !sawOutput) {
    yield buildMalformedSseErrorEvent(malformedEventCount)
    return
  }
  if (!started) {
    yield { kind: 'stream_start', id: respId, model: respModel }
  }
  for (const open of items.values()) {
    yield* flushOpenItem(open)
  }
  items.clear()
  indexToKey.clear()
  yield buildStreamEndEvent('incomplete', { ...usage }, malformedEventCount)
}

export async function* parseOpenAiResponsesSseStream(
  body: ReadableStream<Uint8Array>,
  options: ModelFabricStreamParserOptions
): AsyncGenerator<ModelFabricStreamEvent> {
  yield* applySseRunawayToolArgsBreaker(parseRawOpenAiResponsesSseStream(body, options))
}
