// Live SSE translator: OpenAI Chat Completions SSE -> Anthropic Messages SSE (sequential blocks).
import {
  emptyIrUsage,
  isJsonRecord,
  type ModelFabricIrStopReason,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import { extractOpenAiUsage, mapOpenAiFinishReason } from './model-fabric-openai-response-codec'
import { iterateSseEvents } from './model-fabric-sse-usage'

type PendingToolCall = {
  key: string
  id: string
  name: string
  argsChunks: string[]
  started: boolean
  blockIndex: number
  sawNonEmptyArgs: boolean
}

function formatAnthropicSse(event: string, payload: Record<string, unknown>): string {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
}

/** Translates OpenAI Chat SSE into strictly sequential Anthropic Messages SSE blocks. */
export async function streamOpenAiChatSseToAnthropic(
  upstreamBody: ReadableStream<Uint8Array>,
  writeText: (text: string) => void | Promise<void>,
  options: { model: string; signal?: AbortSignal; stallMs?: number }
): Promise<ModelFabricIrUsage> {
  const usage = emptyIrUsage()
  let messageId = `msg_${Date.now()}`
  let model = options.model
  let started = false
  let nextBlockIndex = 0
  let openTextIndex: number | null = null
  let openThinkingIndex: number | null = null
  let activeToolKey: string | null = null
  const pendingTools = new Map<string, PendingToolCall>()
  let anonToolSeq = 0
  let stopReason: ModelFabricIrStopReason = 'end_turn'
  let sawToolCall = false

  const ensureStarted = async () => {
    if (started) {
      return
    }
    started = true
    await writeText(
      formatAnthropicSse('message_start', {
        type: 'message_start',
        message: {
          id: messageId,
          type: 'message',
          role: 'assistant',
          model,
          content: [],
          stop_reason: null,
          stop_sequence: null,
          usage: {
            input_tokens: usage.inputTokens,
            output_tokens: 0,
            ...(usage.cacheReadTokens > 0 ? { cache_read_input_tokens: usage.cacheReadTokens } : {})
          }
        }
      })
    )
  }

  const sendBlockStop = (index: number) =>
    writeText(formatAnthropicSse('content_block_stop', { type: 'content_block_stop', index }))

  const sendInputDelta = (index: number, partialJson: string) =>
    writeText(
      formatAnthropicSse('content_block_delta', {
        type: 'content_block_delta',
        index,
        delta: { type: 'input_json_delta', partial_json: partialJson }
      })
    )

  const startToolBlock = async (tool: PendingToolCall) => {
    if (tool.started) {
      return
    }
    tool.started = true
    tool.blockIndex = nextBlockIndex++
    await writeText(
      formatAnthropicSse('content_block_start', {
        type: 'content_block_start',
        index: tool.blockIndex,
        content_block: {
          type: 'tool_use',
          id: tool.id || `toolu_${tool.blockIndex}`,
          name: tool.name,
          input: {}
        }
      })
    )
    for (const frag of tool.argsChunks) {
      if (frag.length > 0) {
        tool.sawNonEmptyArgs = true
        await sendInputDelta(tool.blockIndex, frag)
      }
    }
    tool.argsChunks.length = 0
  }

  const flushSingleTool = async (tool: PendingToolCall) => {
    await startToolBlock(tool)
    if (!tool.sawNonEmptyArgs) {
      await sendInputDelta(tool.blockIndex, '{}')
    }
    await sendBlockStop(tool.blockIndex)
  }

  const flushAllTools = async () => {
    if (activeToolKey) {
      const active = pendingTools.get(activeToolKey)
      pendingTools.delete(activeToolKey)
      activeToolKey = null
      if (active) {
        await flushSingleTool(active)
      }
    }
    for (const tool of pendingTools.values()) {
      await flushSingleTool(tool)
    }
    pendingTools.clear()
  }

  const closeOpenBlocks = async (keep?: 'text' | 'thinking' | 'tool') => {
    if (keep !== 'tool' && (activeToolKey !== null || pendingTools.size > 0)) {
      await flushAllTools()
    }
    if (keep !== 'thinking' && openThinkingIndex !== null) {
      await sendBlockStop(openThinkingIndex)
      openThinkingIndex = null
    }
    if (keep !== 'text' && openTextIndex !== null) {
      await sendBlockStop(openTextIndex)
      openTextIndex = null
    }
  }

  for await (const evt of iterateSseEvents(upstreamBody, options)) {
    const trimmed = evt.data.trim()
    if (!trimmed || trimmed === '[DONE]') {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      continue
    }
    if (!isJsonRecord(parsed)) {
      continue
    }
    if (parsed.error !== undefined) {
      const msg =
        isJsonRecord(parsed.error) && typeof parsed.error.message === 'string'
          ? parsed.error.message
          : 'Upstream SSE error.'
      await writeText(
        formatAnthropicSse('error', { type: 'error', error: { type: 'api_error', message: msg } })
      )
      return usage
    }
    if (typeof parsed.id === 'string' && parsed.id) {
      messageId = parsed.id
    }
    if (typeof parsed.model === 'string' && parsed.model) {
      model = parsed.model
    }
    if (parsed.usage) {
      const sample = extractOpenAiUsage(parsed.usage)
      usage.inputTokens = Math.max(usage.inputTokens, sample.inputTokens)
      usage.outputTokens = Math.max(usage.outputTokens, sample.outputTokens)
      usage.cacheReadTokens = Math.max(usage.cacheReadTokens, sample.cacheReadTokens)
    }
    const choices = Array.isArray(parsed.choices) ? parsed.choices : []
    const choice = isJsonRecord(choices[0]) ? choices[0] : null
    if (!choice) {
      continue
    }
    const delta = isJsonRecord(choice.delta) ? choice.delta : null
    if (delta) {
      const thought =
        typeof delta.reasoning_content === 'string'
          ? delta.reasoning_content
          : typeof delta.reasoning === 'string'
            ? delta.reasoning
            : ''
      if (thought) {
        await ensureStarted()
        await closeOpenBlocks('thinking')
        if (openThinkingIndex === null) {
          openThinkingIndex = nextBlockIndex++
          await writeText(
            formatAnthropicSse('content_block_start', {
              type: 'content_block_start',
              index: openThinkingIndex,
              content_block: { type: 'thinking', thinking: '', signature: '' }
            })
          )
        }
        await writeText(
          formatAnthropicSse('content_block_delta', {
            type: 'content_block_delta',
            index: openThinkingIndex,
            delta: { type: 'thinking_delta', thinking: thought }
          })
        )
      }
      if (typeof delta.content === 'string' && delta.content) {
        await ensureStarted()
        await closeOpenBlocks('text')
        if (openTextIndex === null) {
          openTextIndex = nextBlockIndex++
          await writeText(
            formatAnthropicSse('content_block_start', {
              type: 'content_block_start',
              index: openTextIndex,
              content_block: { type: 'text', text: '' }
            })
          )
        }
        await writeText(
          formatAnthropicSse('content_block_delta', {
            type: 'content_block_delta',
            index: openTextIndex,
            delta: { type: 'text_delta', text: delta.content }
          })
        )
      }
      if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
        await ensureStarted()
        await closeOpenBlocks('tool')
        for (const call of delta.tool_calls) {
          if (!isJsonRecord(call)) {
            continue
          }
          const key =
            typeof call.index === 'number'
              ? `idx:${call.index}`
              : typeof call.id === 'string' && call.id
                ? `id:${call.id}`
                : `anon:${anonToolSeq++}`
          const fn = isJsonRecord(call.function) ? call.function : null
          let tool = pendingTools.get(key)
          if (!tool) {
            sawToolCall = true
            tool = {
              key,
              id: '',
              name: '',
              argsChunks: [],
              started: false,
              blockIndex: -1,
              sawNonEmptyArgs: false
            }
            pendingTools.set(key, tool)
            activeToolKey ??= key
          }
          if (typeof call.id === 'string' && call.id && !tool.id) {
            tool.id = call.id
          }
          if (typeof fn?.name === 'string' && fn.name && !tool.started) {
            tool.name += fn.name
          }
          const argFrag = typeof fn?.arguments === 'string' ? fn.arguments : ''
          // Stream live only for the single active tool call once its name is known & args arrive.
          if (key === activeToolKey && tool.name && argFrag.length > 0) {
            await startToolBlock(tool)
            tool.sawNonEmptyArgs = true
            await sendInputDelta(tool.blockIndex, argFrag)
          } else if (argFrag.length > 0) {
            tool.argsChunks.push(argFrag)
          }
        }
      }
    }
    if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
      stopReason = mapOpenAiFinishReason(choice.finish_reason)
    }
  }

  await ensureStarted()
  await closeOpenBlocks()
  const finalStop = stopReason === 'end_turn' && sawToolCall ? 'tool_use' : stopReason
  await writeText(
    formatAnthropicSse('message_delta', {
      type: 'message_delta',
      delta: { stop_reason: finalStop, stop_sequence: null },
      usage: {
        input_tokens: usage.inputTokens,
        output_tokens: usage.outputTokens,
        ...(usage.cacheReadTokens > 0 ? { cache_read_input_tokens: usage.cacheReadTokens } : {})
      }
    })
  )
  await writeText(formatAnthropicSse('message_stop', { type: 'message_stop' }))
  return usage
}
