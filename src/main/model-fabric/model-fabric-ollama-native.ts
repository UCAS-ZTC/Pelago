// Native Ollama `/api/chat` encoder + NDJSON/JSON decoders so `options.num_ctx` is genuinely honored by Ollama.
import { randomUUID } from 'node:crypto'
import {
  formatCustomToolDescription,
  normalizeIrTurnPairs,
  wrapCustomToolSchema
} from './model-fabric-ir-normalization'
import type {
  ModelFabricIrRequest,
  ModelFabricIrResponse,
  ModelFabricIrUsage
} from './model-fabric-ir-types'
import { isJsonRecord } from './model-fabric-ir-types'
import { readChunksWithStallWatch } from './model-fabric-sse-usage'
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'

const MAX_NDJSON_LINE_BYTES = 8 * 1024 * 1024

/** Derives Ollama's native `POST /api/chat` URL from a normalized provider base URL (e.g. `.../v1` or `.../ollama/v1`). */
export function deriveOllamaNativeChatUrl(normalizedBaseUrl: string): string | null {
  try {
    const parsed = new URL(normalizedBaseUrl)
    const cleanPath = parsed.pathname.replace(/\/+$/, '').replace(/\/(?:api\/)?v1$/i, '')
    parsed.pathname = `${cleanPath}/api/chat`
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString()
  } catch {
    return null
  }
}

function parseJsonArgsObject(argsJson: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(argsJson || '{}')
    if (isJsonRecord(parsed)) { return parsed }
  } catch { /* fall back to empty object */ }
  return {}
}

/** Encodes a ModelFabric IR request into Ollama's native `/api/chat` payload with explicit `options.num_ctx`. */
export function encodeIrToOllamaNativeChat(
  ir: ModelFabricIrRequest,
  targetModel: string
): Record<string, unknown> {
  const messages: Record<string, unknown>[] = []
  const sysText = ir.system.filter((s) => s.trim()).join('\n\n')
  if (sysText) { messages.push({ role: 'system', content: sysText }) }
  const normalizedMessages = normalizeIrTurnPairs(ir.messages)
  const prevCallNames = new Map<string, string>()

  for (const msg of normalizedMessages) {
    if (msg.role === 'user') {
      const texts: string[] = []
      const images: string[] = []
      const toolResults: { name: string; content: string }[] = []
      for (const part of msg.parts) {
        if (part.kind === 'text' && part.text) { texts.push(part.text) }
        else if (part.kind === 'image' && part.data) { images.push(part.data) }
        else if (part.kind === 'tool_result') {
          const resolvedName = part.name?.trim() || prevCallNames.get(part.callId) || 'tool'
          const bodyText = part.isError ? `[error] ${part.text || ''}` : part.text || ''
          toolResults.push({ name: resolvedName, content: bodyText })
          if (part.images?.length) {
            for (const img of part.images) {
              if (img.data) { images.push(img.data) }
            }
          }
        }
      }
      for (const tr of toolResults) { messages.push({ role: 'tool', tool_name: tr.name, content: tr.content }) }
      if (texts.length > 0 || images.length > 0) {
        messages.push({ role: 'user', content: texts.join('\n'), ...(images.length > 0 ? { images } : {}) })
      }
      continue
    }
    const texts: string[] = []
    const toolCalls: Record<string, unknown>[] = []
    for (const part of msg.parts) {
      if (part.kind === 'text' && part.text) { texts.push(part.text) }
      else if (part.kind === 'tool_call' && part.callKind !== 'server') {
        if (part.id && part.name) { prevCallNames.set(part.id, part.name) }
        toolCalls.push({ function: { name: part.name, arguments: parseJsonArgsObject(part.argsJson) } })
      }
    }
    if (texts.length > 0 || toolCalls.length > 0) {
      messages.push({ role: 'assistant', content: texts.join(''), ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}) })
    }
  }

  const options: Record<string, unknown> = {}
  if (ir.ollamaNumCtx !== undefined && Number.isFinite(ir.ollamaNumCtx) && ir.ollamaNumCtx >= 512) { options.num_ctx = Math.floor(ir.ollamaNumCtx) }
  if (ir.maxTokens !== undefined && ir.maxTokens > 0) { options.num_predict = Math.floor(ir.maxTokens) }
  if (ir.temperature !== undefined) { options.temperature = ir.temperature }
  if (ir.topP !== undefined) { options.top_p = ir.topP }
  if (ir.stopSequences && ir.stopSequences.length > 0) { options.stop = ir.stopSequences }

  const out: Record<string, unknown> = {
    model: targetModel || ir.model,
    messages,
    stream: ir.stream,
    ...(Object.keys(options).length > 0 ? { options } : {})
  }
  const fnTools = ir.tools.filter((t) => t.kind !== 'builtin')
  if (fnTools.length > 0) {
    out.tools = fnTools.map((t) => {
      const description = formatCustomToolDescription(t)
      return {
        type: 'function',
        function: { name: t.name, ...(description ? { description } : {}), parameters: wrapCustomToolSchema(t) }
      }
    })
  }
  if (ir.responseFormat?.kind === 'json_object') { out.format = 'json' }
  else if (ir.responseFormat?.kind === 'json_schema') { out.format = ir.responseFormat.schema }
  return out
}

function extractOllamaUsage(obj: Record<string, unknown>): ModelFabricIrUsage | null {
  const inputTokens =
    typeof obj.prompt_eval_count === 'number' && Number.isFinite(obj.prompt_eval_count)
      ? Math.max(0, Math.floor(obj.prompt_eval_count))
      : undefined
  const outputTokens =
    typeof obj.eval_count === 'number' && Number.isFinite(obj.eval_count)
      ? Math.max(0, Math.floor(obj.eval_count))
      : undefined
  if (inputTokens === undefined && outputTokens === undefined) { return null }
  return { inputTokens: inputTokens ?? 0, outputTokens: outputTokens ?? 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
}

function decodeOllamaToolCalls(raw: unknown): { id: string; name: string; argsJson: string }[] {
  if (!Array.isArray(raw)) { return [] }
  const out: { id: string; name: string; argsJson: string }[] = []
  for (const item of raw) {
    if (!isJsonRecord(item)) { continue }
    const fn = isJsonRecord(item.function) ? item.function : null
    const name = typeof fn?.name === 'string' ? fn.name.trim() : ''
    if (!name) { continue }
    const rawArgs = fn?.arguments
    const argsJson =
      typeof rawArgs === 'string'
        ? rawArgs
        : rawArgs && typeof rawArgs === 'object'
          ? JSON.stringify(rawArgs)
          : '{}'
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim()
        : `ollama_call_${randomUUID().slice(0, 12)}`
    out.push({ id, name, argsJson })
  }
  return out
}

/** Decodes a non-streaming Ollama `/api/chat` JSON object into `ModelFabricIrResponse`. */
export function decodeOllamaNativeChatResponse(
  body: Record<string, unknown>,
  fallbackModel: string
): ModelFabricIrResponse {
  const msg = isJsonRecord(body.message) ? body.message : {}
  const parts: ModelFabricIrResponse['parts'] = []
  if (typeof msg.thinking === 'string' && msg.thinking) { parts.push({ kind: 'thinking', text: msg.thinking }) }
  if (typeof msg.content === 'string' && msg.content) { parts.push({ kind: 'text', text: msg.content }) }
  const calls = decodeOllamaToolCalls(msg.tool_calls)
  for (const tc of calls) { parts.push({ kind: 'tool_call', id: tc.id, name: tc.name, argsJson: tc.argsJson }) }
  const usage = extractOllamaUsage(body)
  return {
    id: `ollama_${randomUUID().slice(0, 10)}`,
    model: typeof body.model === 'string' && body.model ? body.model : fallbackModel,
    parts,
    stopReason: calls.length > 0 ? 'tool_use' : body.done_reason === 'length' ? 'max_tokens' : 'end_turn',
    usage: usage ?? { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0 }
  }
}

/** Streams NDJSON lines from Ollama's native `/api/chat` response with stall watch, EOF flush, and incomplete detection. */
export async function* decodeOllamaNativeChatNdjsonStream(
  body: ReadableStream<Uint8Array>,
  fallbackModel: string,
  options: { signal?: AbortSignal; stallMs?: number } = {}
): AsyncGenerator<ModelFabricStreamEvent> {
  const decoder = new TextDecoder()
  let buf = ''
  let sawToolCall = false
  let modelName = fallbackModel
  let started = false
  let activeThinkingKey: string | null = null
  let activeTextKey: string | null = null
  let thinkIdx = 0
  let textIdx = 0
  let toolIdx = 0
  let doneEmitted = false
  let lastUsage: ModelFabricIrUsage | null = null

  const closeOpenBlocks = (): ModelFabricStreamEvent[] => {
    const out: ModelFabricStreamEvent[] = []
    if (activeThinkingKey) {
      out.push({ kind: 'block_stop', blockKey: activeThinkingKey })
      activeThinkingKey = null
    }
    if (activeTextKey) {
      out.push({ kind: 'block_stop', blockKey: activeTextKey })
      activeTextKey = null
    }
    return out
  }

  const processLine = (rawLine: string): { events: ModelFabricStreamEvent[]; fatal: boolean } => {
    const line = rawLine.trim()
    if (!line) { return { events: [], fatal: false } }
    let parsed: unknown
    try { parsed = JSON.parse(line) } catch { return { events: [], fatal: false } }
    if (!isJsonRecord(parsed)) { return { events: [], fatal: false } }
    const out: ModelFabricStreamEvent[] = []
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      out.push({ kind: 'stream_error', message: parsed.error.trim() })
      return { events: out, fatal: true }
    }
    if (typeof parsed.model === 'string' && parsed.model) { modelName = parsed.model }
    if (!started) {
      started = true
      out.push({ kind: 'stream_start', id: `ollama_${randomUUID().slice(0, 10)}`, model: modelName })
    }
    const msg = isJsonRecord(parsed.message) ? parsed.message : null
    if (msg) {
      if (typeof msg.thinking === 'string' && msg.thinking) {
        if (activeTextKey) { out.push({ kind: 'block_stop', blockKey: activeTextKey }); activeTextKey = null }
        if (!activeThinkingKey) {
          activeThinkingKey = `thinking:${thinkIdx++}`
          out.push({ kind: 'block_start', blockKey: activeThinkingKey, blockKind: 'thinking' })
        }
        out.push({ kind: 'block_delta', blockKey: activeThinkingKey, deltaType: 'thinking', text: msg.thinking })
      }
      if (typeof msg.content === 'string' && msg.content) {
        if (activeThinkingKey) { out.push({ kind: 'block_stop', blockKey: activeThinkingKey }); activeThinkingKey = null }
        if (!activeTextKey) {
          activeTextKey = `text:${textIdx++}`
          out.push({ kind: 'block_start', blockKey: activeTextKey, blockKind: 'text' })
        }
        out.push({ kind: 'block_delta', blockKey: activeTextKey, deltaType: 'text', text: msg.content })
      }
      for (const tc of decodeOllamaToolCalls(msg.tool_calls)) {
        out.push(...closeOpenBlocks())
        sawToolCall = true
        const blockKey = `tool:${toolIdx++}`
        out.push(
          { kind: 'block_start', blockKey, blockKind: 'tool_call', callId: tc.id, name: tc.name, callKind: 'function' },
          { kind: 'block_delta', blockKey, deltaType: 'tool_args', text: tc.argsJson },
          { kind: 'block_stop', blockKey, argsJson: tc.argsJson }
        )
      }
    }
    if (parsed.done === true) {
      out.push(...closeOpenBlocks())
      const usage = extractOllamaUsage(parsed)
      if (usage) { lastUsage = usage; out.push({ kind: 'usage_delta', usage }) }
      doneEmitted = true
      out.push({
        kind: 'stream_end',
        stopReason: sawToolCall ? 'tool_use' : parsed.done_reason === 'length' ? 'max_tokens' : 'end_turn',
        ...(lastUsage ? { usage: lastUsage } : {})
      })
    }
    return { events: out, fatal: false }
  }

  for await (const value of readChunksWithStallWatch(body, options)) {
    buf += decoder.decode(value, { stream: true })
    if (Buffer.byteLength(buf, 'utf8') > MAX_NDJSON_LINE_BYTES) {
      yield { kind: 'stream_error', message: 'Ollama native stream frame exceeded maximum line size.' }
      return
    }
    const lines = buf.split('\n')
    buf = lines.pop() ?? ''
    for (const rawLine of lines) {
      const { events, fatal } = processLine(rawLine)
      for (const ev of events) { yield ev }
      if (fatal) { return }
    }
  }
  const trailing = buf + decoder.decode()
  if (trailing.trim()) {
    for (const rawLine of trailing.split('\n')) {
      const { events, fatal } = processLine(rawLine)
      for (const ev of events) { yield ev }
      if (fatal) { return }
    }
  }
  if (!doneEmitted) {
    if (!started) {
      started = true
      yield { kind: 'stream_start', id: `ollama_${randomUUID().slice(0, 10)}`, model: modelName }
    }
    for (const ev of closeOpenBlocks()) { yield ev }
    yield { kind: 'stream_end', stopReason: 'incomplete' }
  }
}
