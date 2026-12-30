// Same-protocol OpenAI Responses pass-through sanitizer for Codex `custom_tool_call` payloads.
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import { emptyIrUsage, isJsonRecord, type ModelFabricIrUsage } from './model-fabric-ir-types'
import { unwrapCustomToolInput } from './model-fabric-custom-tool'
import { extractOpenAiUsage } from './model-fabric-openai-response-codec'
import type { ModelFabricCacheSignal } from './model-fabric-cache-signal'
import {
  extractJsonBodyUsage,
  extractJsonCacheSignal,
  iterateSseEvents,
  tapPassThroughSseUsage
} from './model-fabric-sse-usage'
import { formatNamedSse, mergeStreamUsage } from './model-fabric-stream-ir-types'

function normalizeResponsesOutputItem(
  item: unknown,
  customToolNames: ReadonlySet<string>
): { item: unknown; changed: boolean } {
  if (!isJsonRecord(item)) {
    return { item, changed: false }
  }
  const name = typeof item.name === 'string' ? item.name : ''
  if (!name || !customToolNames.has(name)) {
    return { item, changed: false }
  }
  if (item.type === 'custom_tool_call' && typeof item.input === 'string') {
    const clean = unwrapCustomToolInput(item.input, name)
    return clean === item.input ? { item, changed: false } : { item: { ...item, input: clean }, changed: true }
  }
  if (item.type === 'function_call' && typeof item.arguments === 'string') {
    const { arguments: rawArgs, ...rest } = item
    return {
      item: { ...rest, type: 'custom_tool_call', input: unwrapCustomToolInput(rawArgs, name) },
      changed: true
    }
  }
  return { item, changed: false }
}

/** Unwraps JSON/fence shells on `custom_tool_call` items in a same-protocol Responses JSON body. */
export function normalizeResponsesPassThroughJson(
  parsed: unknown,
  customToolNames: ReadonlySet<string> | undefined
): { body: unknown; changed: boolean } {
  if (!customToolNames || customToolNames.size === 0 || !isJsonRecord(parsed) || !Array.isArray(parsed.output)) {
    return { body: parsed, changed: false }
  }
  let changed = false
  const output = parsed.output.map((entry) => {
    const next = normalizeResponsesOutputItem(entry, customToolNames)
    if (next.changed) {
      changed = true
    }
    return next.item
  })
  return changed ? { body: { ...parsed, output }, changed: true } : { body: parsed, changed: false }
}

/** Re-encodes `buf` only when a same-protocol Responses JSON body had a wrapped custom tool call. */
export function inspectSameProtocolJsonResponse(
  buf: Buffer,
  contentType: string,
  routeKind: string,
  protocol: ModelFabricProtocol,
  customToolNames: ReadonlySet<string> | undefined,
  onCacheSignal: (signal: ModelFabricCacheSignal | null) => void
): { outBuf: Buffer; usage: ModelFabricIrUsage | null } {
  if (!contentType.includes('json') || routeKind !== 'infer') {
    return { outBuf: buf, usage: null }
  }
  try {
    const parsed: unknown = JSON.parse(buf.toString('utf8'))
    const usage = extractJsonBodyUsage(parsed, protocol)
    onCacheSignal(extractJsonCacheSignal(parsed, protocol))
    if (protocol === 'openai-responses' && customToolNames?.size) {
      const normalized = normalizeResponsesPassThroughJson(parsed, customToolNames)
      if (normalized.changed) {
        return { outBuf: Buffer.from(JSON.stringify(normalized.body), 'utf8'), usage }
      }
    }
    return { outBuf: buf, usage }
  } catch {
    return { outBuf: buf, usage: null }
  }
}

type TrackedCustomItem = {
  itemId: string
  outputIndex: number
  name: string
  buf: string
}

/**
 * Streams same-protocol OpenAI Responses SSE while unwrapping any JSON or Markdown code-fence
 * shell around declared custom tool calls (e.g. `apply_patch`), leaving all other frames intact.
 */
export async function passThroughResponsesCustomToolSse(
  body: ReadableStream<Uint8Array>,
  customToolNames: ReadonlySet<string>,
  writeChunk: (chunk: Uint8Array) => Promise<void> | void,
  options: {
    signal?: AbortSignal
    stallMs?: number
    onCacheSignal?: (signal: ModelFabricCacheSignal) => void
    onUsageSnapshot?: (usage: ModelFabricIrUsage) => void
  }
): Promise<ModelFabricIrUsage | null> {
  const usage = emptyIrUsage()
  let sawUsage = false
  const enc = new TextEncoder()
  const trackedById = new Map<string, TrackedCustomItem>()
  const trackedByIndex = new Map<number, TrackedCustomItem>()

  const writeSse = async (eventName: string, payload: Record<string, unknown>): Promise<void> => {
    await writeChunk(enc.encode(formatNamedSse(eventName, payload)))
  }

  const lookupTracked = (parsed: Record<string, unknown>): TrackedCustomItem | undefined => {
    if (typeof parsed.item_id === 'string' && trackedById.has(parsed.item_id)) {
      return trackedById.get(parsed.item_id)
    }
    if (typeof parsed.output_index === 'number' && trackedByIndex.has(parsed.output_index)) {
      return trackedByIndex.get(parsed.output_index)
    }
    return undefined
  }

  const track = (item: Record<string, unknown>, outIdx: number): TrackedCustomItem => {
    const itemId = typeof item.id === 'string' && item.id ? item.id : `idx:${outIdx}`
    const entry: TrackedCustomItem = { itemId, outputIndex: outIdx, name: String(item.name), buf: '' }
    trackedById.set(itemId, entry)
    if (outIdx >= 0) {
      trackedByIndex.set(outIdx, entry)
    }
    return entry
  }

  const untrack = (entry: TrackedCustomItem): void => {
    trackedById.delete(entry.itemId)
    if (entry.outputIndex >= 0) {
      trackedByIndex.delete(entry.outputIndex)
    }
  }

  try {
    for await (const evt of iterateSseEvents(body, {
      signal: options.signal,
      stallMs: options.stallMs
    })) {
      const trimmed = evt.data.trim()
      if (!trimmed) {
        continue
      }
      if (trimmed === '[DONE]') {
        await writeChunk(enc.encode('data: [DONE]\n\n'))
        continue
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(trimmed)
      } catch {
        const rawFrame = evt.event ? `event: ${evt.event}\ndata: ${evt.data}\n\n` : `data: ${evt.data}\n\n`
        await writeChunk(enc.encode(rawFrame))
        continue
      }
      if (!isJsonRecord(parsed)) {
        await writeChunk(enc.encode(`data: ${evt.data}\n\n`))
        continue
      }
      const type = typeof parsed.type === 'string' ? parsed.type : evt.event
      if (type === 'response.output_item.added' && isJsonRecord(parsed.item)) {
        const item = parsed.item
        const name = typeof item.name === 'string' ? item.name : ''
        if ((item.type === 'custom_tool_call' || item.type === 'function_call') && customToolNames.has(name)) {
          const outIdx = typeof parsed.output_index === 'number' ? parsed.output_index : -1
          track(item, outIdx)
          const { arguments: _dropArgs, ...rest } = item
          await writeSse(type, { ...parsed, item: { ...rest, type: 'custom_tool_call', input: '' } })
          continue
        }
      }
      if (type === 'response.custom_tool_call_input.delta' || type === 'response.function_call_arguments.delta') {
        const tracked = lookupTracked(parsed)
        if (tracked) {
          if (typeof parsed.delta === 'string') {
            tracked.buf += parsed.delta
          }
          continue
        }
      }
      if (type === 'response.custom_tool_call_input.done' || type === 'response.function_call_arguments.done') {
        const tracked = lookupTracked(parsed)
        if (tracked) {
          if (!tracked.buf) {
            if (typeof parsed.input === 'string') {
              tracked.buf = parsed.input
            } else if (typeof parsed.arguments === 'string') {
              tracked.buf = parsed.arguments
            }
          }
          continue
        }
      }
      if (type === 'response.output_item.done' && isJsonRecord(parsed.item)) {
        const item = parsed.item
        const name = typeof item.name === 'string' ? item.name : ''
        const outIdx = typeof parsed.output_index === 'number' ? parsed.output_index : -1
        const tracked =
          (typeof item.id === 'string' ? trackedById.get(item.id) : undefined) ??
          (outIdx >= 0 ? trackedByIndex.get(outIdx) : undefined)
        if (tracked || ((item.type === 'custom_tool_call' || item.type === 'function_call') && customToolNames.has(name))) {
          const rawInput =
            tracked?.buf ||
            (typeof item.input === 'string' ? item.input : typeof item.arguments === 'string' ? item.arguments : '')
          const cleanInput = unwrapCustomToolInput(rawInput, tracked?.name ?? name)
          const itemId = typeof item.id === 'string' ? item.id : tracked?.itemId ?? `ctc_${outIdx}`
          if (tracked) {
            untrack(tracked)
          }
          if (cleanInput.length > 0) {
            await writeSse('response.custom_tool_call_input.delta', {
              type: 'response.custom_tool_call_input.delta',
              item_id: itemId,
              output_index: Math.max(outIdx, 0),
              delta: cleanInput
            })
          }
          await writeSse('response.custom_tool_call_input.done', {
            type: 'response.custom_tool_call_input.done',
            item_id: itemId,
            output_index: Math.max(outIdx, 0),
            input: cleanInput
          })
          const { arguments: _dropArgs, ...rest } = item
          await writeSse(type, { ...parsed, item: { ...rest, type: 'custom_tool_call', input: cleanInput } })
          continue
        }
      }
      if (type === 'response.completed' || type === 'response.incomplete') {
        const resp = isJsonRecord(parsed.response) ? parsed.response : null
        if (resp?.usage) {
          sawUsage = true
          mergeStreamUsage(usage, extractOpenAiUsage(resp.usage))
          const sig = extractJsonCacheSignal(resp, 'openai-responses')
          if (sig) {
            options.onCacheSignal?.(sig)
          }
        }
        const normalized = normalizeResponsesPassThroughJson(resp, customToolNames)
        if (normalized.changed && isJsonRecord(normalized.body)) {
          await writeSse(type, { ...parsed, response: normalized.body })
          continue
        }
      }
      await writeSse(evt.event && evt.event !== 'message' ? evt.event : type, parsed)
    }
  } finally {
    if (sawUsage) {
      options.onUsageSnapshot?.({ ...usage })
    }
  }
  return sawUsage ? usage : null
}

/** Dispatches same-protocol SSE pass-through, adding custom-tool shell unwrapping for Responses streams. */
export function tapSameProtocolSse(
  body: ReadableStream<Uint8Array>,
  protocol: ModelFabricProtocol,
  customToolNames: ReadonlySet<string> | undefined,
  writeChunk: (chunk: Uint8Array) => Promise<void> | void,
  options: {
    signal?: AbortSignal
    stallMs?: number
    onCacheSignal?: (signal: ModelFabricCacheSignal) => void
    onUsageSnapshot?: (usage: ModelFabricIrUsage) => void
  }
): Promise<ModelFabricIrUsage | null> {
  return protocol === 'openai-responses' && customToolNames?.size
    ? passThroughResponsesCustomToolSse(body, customToolNames, writeChunk, options)
    : tapPassThroughSseUsage(body, protocol, writeChunk, options)
}
