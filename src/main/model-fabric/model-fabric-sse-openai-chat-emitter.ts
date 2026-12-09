// Emits OpenAI Chat Completions SSE frames from canonical streaming IR events.
import {
  emptyIrUsage,
  type ModelFabricIrStopReason,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import { mapIrStopToOpenAiFinish } from './model-fabric-openai-response-codec'
import {
  formatDataSse,
  mergeStreamUsage,
  type ModelFabricStreamEmitterOptions,
  type ModelFabricStreamEvent,
  type ModelFabricStreamWriteFn
} from './model-fabric-stream-ir-types'

type OpenAiToolState = {
  index: number
  callId: string
  name: string
  emittedArgs: boolean
  stopArgsJson?: string
}

export async function emitOpenAiChatSseStream(
  events: AsyncIterable<ModelFabricStreamEvent>,
  writeText: ModelFabricStreamWriteFn,
  options: ModelFabricStreamEmitterOptions
): Promise<ModelFabricIrUsage> {
  const usage = emptyIrUsage()
  const created = Math.floor(Date.now() / 1000)
  let id = `chatcmpl_${Date.now()}`
  let model = options.model
  let sentRole = false
  let nextToolIndex = 0
  let seenToolCalls = false
  let stopReason: ModelFabricIrStopReason = 'end_turn'
  const toolBlocks = new Map<string, OpenAiToolState>()

  const writeChunk = async (
    choices: Record<string, unknown>[],
    usagePayload?: Record<string, unknown>
  ): Promise<void> => {
    await writeText(
      formatDataSse({
        id,
        object: 'chat.completion.chunk',
        created,
        model,
        choices,
        ...(usagePayload ? { usage: usagePayload } : {})
      })
    )
  }

  const ensureRole = async (): Promise<void> => {
    if (sentRole) {
      return
    }
    sentRole = true
    await writeChunk([{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }])
  }

  const ensureTool = async (
    blockKey: string,
    callId?: string,
    name?: string
  ): Promise<OpenAiToolState> => {
    const existing = toolBlocks.get(blockKey)
    if (existing) {
      return existing
    }
    await ensureRole()
    const index = nextToolIndex++
    const state: OpenAiToolState = {
      index,
      callId: callId && callId.length > 0 ? callId : `call_${index}`,
      name: name && name.length > 0 ? name : 'tool',
      emittedArgs: false
    }
    toolBlocks.set(blockKey, state)
    seenToolCalls = true
    await writeChunk([
      {
        index: 0,
        delta: {
          tool_calls: [
            {
              index,
              id: state.callId,
              type: 'function',
              function: { name: state.name, arguments: '' }
            }
          ]
        },
        finish_reason: null
      }
    ])
    return state
  }

  const finalizeToolArgs = async (state: OpenAiToolState): Promise<void> => {
    if (state.emittedArgs) {
      return
    }
    state.emittedArgs = true
    const fallback = state.stopArgsJson && state.stopArgsJson.length > 0 ? state.stopArgsJson : '{}'
    await writeChunk([
      {
        index: 0,
        delta: { tool_calls: [{ index: state.index, function: { arguments: fallback } }] },
        finish_reason: null
      }
    ])
  }

  for await (const ev of events) {
    switch (ev.kind) {
      case 'stream_start':
        if (ev.id) {
          id = ev.id
        }
        if (ev.model) {
          model = ev.model
        }
        if (ev.usage) {
          mergeStreamUsage(usage, ev.usage)
        }
        await ensureRole()
        break
      case 'block_start':
        if (ev.blockKind === 'tool_call') {
          await ensureTool(ev.blockKey, ev.callId, ev.name)
        }
        break
      case 'block_delta':
        if (!ev.text) {
          break
        }
        if (ev.deltaType === 'thinking') {
          await ensureRole()
          await writeChunk([
            { index: 0, delta: { reasoning_content: ev.text }, finish_reason: null }
          ])
        } else if (ev.deltaType === 'text') {
          await ensureRole()
          await writeChunk([{ index: 0, delta: { content: ev.text }, finish_reason: null }])
        } else if (ev.deltaType === 'tool_args') {
          const state = await ensureTool(ev.blockKey)
          state.emittedArgs = true
          await writeChunk([
            {
              index: 0,
              delta: { tool_calls: [{ index: state.index, function: { arguments: ev.text } }] },
              finish_reason: null
            }
          ])
        }
        break
      case 'block_stop': {
        const state = toolBlocks.get(ev.blockKey)
        if (!state) {
          break
        }
        if (ev.thoughtSignature) {
          options.onThoughtSignature?.(state.callId, ev.thoughtSignature)
        }
        state.stopArgsJson = ev.argsJson
        await finalizeToolArgs(state)
        break
      }
      case 'usage_delta':
        mergeStreamUsage(usage, ev.usage, ev.cumulativePrompt)
        break
      case 'stream_end':
        stopReason = ev.stopReason
        if (ev.usage) {
          mergeStreamUsage(usage, ev.usage)
        }
        break
      case 'stream_error':
        await writeText(
          formatDataSse({
            error: {
              message: ev.message,
              type: 'api_error',
              ...(ev.code ? { code: ev.code } : {})
            }
          })
        )
        await writeText('data: [DONE]\n\n')
        return usage
    }
  }

  await ensureRole()
  for (const state of toolBlocks.values()) {
    await finalizeToolArgs(state)
  }
  const finalStop: ModelFabricIrStopReason =
    stopReason === 'end_turn' && seenToolCalls ? 'tool_use' : stopReason
  await writeChunk([{ index: 0, delta: {}, finish_reason: mapIrStopToOpenAiFinish(finalStop) }])
  const inputTotal = usage.inputTokens + usage.cacheReadTokens + usage.cacheCreationTokens
  await writeChunk([], {
    prompt_tokens: inputTotal,
    completion_tokens: usage.outputTokens,
    total_tokens: inputTotal + usage.outputTokens,
    prompt_tokens_details: { cached_tokens: usage.cacheReadTokens }
  })
  await writeText('data: [DONE]\n\n')
  return usage
}
