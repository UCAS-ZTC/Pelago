// Live SSE stream translator: Anthropic Messages SSE -> OpenAI Chat Completions SSE.
import {
  extractAnthropicUsage,
  mapAnthropicStopReason
} from './model-fabric-anthropic-response-codec'
import { emptyIrUsage, isJsonRecord, type ModelFabricIrUsage } from './model-fabric-ir-types'
import { mapIrStopToOpenAiFinish } from './model-fabric-openai-response-codec'
import { iterateSseEvents } from './model-fabric-sse-usage'

type ToolBlockState = {
  callIdx: number
  sawArgs: boolean
  initialInput: Record<string, unknown> | null
  closed: boolean
}

/** Translates an Anthropic Messages SSE stream into OpenAI Chat Completions SSE events. */
export async function streamAnthropicSseToOpenAiChat(
  upstreamBody: ReadableStream<Uint8Array>,
  writeText: (text: string) => void | Promise<void>,
  options: { model: string; signal?: AbortSignal; stallMs?: number }
): Promise<ModelFabricIrUsage> {
  const usage = emptyIrUsage()
  let completionId = `chatcmpl_${Date.now()}`
  let model = options.model
  const created = Math.floor(Date.now() / 1000)
  let sentRole = false
  let nextToolCallIdx = 0
  let sawToolCall = false
  const toolsByBlock = new Map<number, ToolBlockState>()
  let finishReason: string | null = null

  const emitChunk = (delta: Record<string, unknown>, finish: string | null = null) =>
    writeText(
      `data: ${JSON.stringify({
        id: completionId,
        object: 'chat.completion.chunk',
        created,
        model,
        choices: [{ index: 0, delta, finish_reason: finish }]
      })}\n\n`
    )

  const ensureRoleSent = async (initialContent: string | null = '') => {
    if (sentRole) {
      return
    }
    sentRole = true
    await emitChunk({ role: 'assistant', content: initialContent })
  }

  const closeToolBlock = async (state: ToolBlockState) => {
    if (state.closed) {
      return
    }
    state.closed = true
    if (!state.sawArgs) {
      const fallback = state.initialInput ? JSON.stringify(state.initialInput) : '{}'
      await emitChunk({ tool_calls: [{ index: state.callIdx, function: { arguments: fallback } }] })
    }
  }

  for await (const evt of iterateSseEvents(upstreamBody, options)) {
    const trimmed = evt.data.trim()
    if (!trimmed) {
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
    const kind = typeof parsed.type === 'string' ? parsed.type : evt.event
    if (kind === 'error') {
      const msg =
        isJsonRecord(parsed.error) && typeof parsed.error.message === 'string'
          ? parsed.error.message
          : 'Upstream Anthropic SSE error.'
      await writeText(`data: ${JSON.stringify({ error: { message: msg, type: 'api_error' } })}\n\n`)
      await writeText('data: [DONE]\n\n')
      return usage
    }
    if (kind === 'message_start' && isJsonRecord(parsed.message)) {
      if (typeof parsed.message.id === 'string' && parsed.message.id) {
        completionId = parsed.message.id
      }
      if (typeof parsed.message.model === 'string' && parsed.message.model) {
        model = parsed.message.model
      }
      if (parsed.message.usage) {
        const sample = extractAnthropicUsage(parsed.message.usage)
        usage.inputTokens = Math.max(usage.inputTokens, sample.inputTokens)
        usage.cacheReadTokens = Math.max(usage.cacheReadTokens, sample.cacheReadTokens)
        usage.cacheCreationTokens = Math.max(usage.cacheCreationTokens, sample.cacheCreationTokens)
      }
      await ensureRoleSent('')
    } else if (kind === 'content_block_start' && isJsonRecord(parsed.content_block)) {
      const blk = parsed.content_block
      const blockIdx = typeof parsed.index === 'number' ? parsed.index : 0
      if (blk.type === 'tool_use') {
        sawToolCall = true
        const callIdx = nextToolCallIdx++
        const initialInput =
          isJsonRecord(blk.input) && Object.keys(blk.input).length > 0 ? blk.input : null
        toolsByBlock.set(blockIdx, { callIdx, sawArgs: false, initialInput, closed: false })
        await ensureRoleSent(null)
        await emitChunk({
          tool_calls: [
            {
              index: callIdx,
              id: typeof blk.id === 'string' && blk.id ? blk.id : `call_${callIdx}`,
              type: 'function',
              function: { name: typeof blk.name === 'string' ? blk.name : '', arguments: '' }
            }
          ]
        })
      }
    } else if (kind === 'content_block_delta' && isJsonRecord(parsed.delta)) {
      const delta = parsed.delta
      const blockIdx = typeof parsed.index === 'number' ? parsed.index : 0
      if (delta.type === 'text_delta' && typeof delta.text === 'string') {
        await ensureRoleSent('')
        await emitChunk({ content: delta.text })
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
        await ensureRoleSent('')
        await emitChunk({ reasoning_content: delta.thinking })
      } else if (delta.type === 'input_json_delta' && typeof delta.partial_json === 'string') {
        const state = toolsByBlock.get(blockIdx)
        if (state && delta.partial_json.length > 0) {
          state.sawArgs = true
          await emitChunk({
            tool_calls: [{ index: state.callIdx, function: { arguments: delta.partial_json } }]
          })
        }
      }
    } else if (kind === 'content_block_stop') {
      const state = toolsByBlock.get(typeof parsed.index === 'number' ? parsed.index : 0)
      if (state) {
        await closeToolBlock(state)
      }
    } else if (kind === 'message_delta') {
      if (isJsonRecord(parsed.delta) && parsed.delta.stop_reason != null) {
        finishReason = mapIrStopToOpenAiFinish(mapAnthropicStopReason(parsed.delta.stop_reason))
      }
      if (parsed.usage) {
        const sample = extractAnthropicUsage(parsed.usage)
        usage.outputTokens = Math.max(usage.outputTokens, sample.outputTokens)
        if (sample.inputTokens > 0) {
          usage.inputTokens = Math.max(usage.inputTokens, sample.inputTokens)
        }
        if (sample.cacheReadTokens > 0) {
          usage.cacheReadTokens = Math.max(usage.cacheReadTokens, sample.cacheReadTokens)
        }
        if (sample.cacheCreationTokens > 0) {
          usage.cacheCreationTokens = Math.max(
            usage.cacheCreationTokens,
            sample.cacheCreationTokens
          )
        }
      }
    }
  }

  for (const state of toolsByBlock.values()) {
    await closeToolBlock(state)
  }
  await ensureRoleSent('')
  const resolvedFinish =
    finishReason === null || (finishReason === 'stop' && sawToolCall)
      ? sawToolCall
        ? 'tool_calls'
        : 'stop'
      : finishReason
  await emitChunk({}, resolvedFinish)
  const totalPrompt = usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens
  await writeText(
    `data: ${JSON.stringify({
      id: completionId,
      object: 'chat.completion.chunk',
      created,
      model,
      choices: [],
      usage: {
        prompt_tokens: totalPrompt,
        completion_tokens: usage.outputTokens,
        total_tokens: totalPrompt + usage.outputTokens,
        ...(usage.cacheReadTokens > 0
          ? { prompt_tokens_details: { cached_tokens: usage.cacheReadTokens } }
          : {})
      }
    })}\n\n`
  )
  await writeText('data: [DONE]\n\n')
  return usage
}
