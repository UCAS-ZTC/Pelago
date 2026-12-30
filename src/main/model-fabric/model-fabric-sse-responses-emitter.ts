// Emits OpenAI Responses API (`/v1/responses`) SSE frames from canonical streaming IR events.
import {
  emptyIrUsage,
  type ModelFabricIrStopReason,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import { encodeResponsesUsageObject } from './model-fabric-responses-response-codec'
import { responsesToolCallName } from './model-fabric-responses-tools'
import {
  closeResponsesStreamBlock,
  openResponsesStreamBlock,
  type ResponsesBlockState,
  type ResponsesItemEmitContext
} from './model-fabric-sse-responses-item-lifecycle'
import {
  formatNamedSse,
  mergeStreamUsage,
  type ModelFabricStreamBlockKind,
  type ModelFabricStreamEmitterOptions,
  type ModelFabricStreamEvent,
  type ModelFabricStreamWriteFn
} from './model-fabric-stream-ir-types'

function incompleteDetailsFor(stopReason: ModelFabricIrStopReason): Record<string, string> | null {
  if (stopReason === 'max_tokens') {
    return { reason: 'max_output_tokens' }
  }
  if (stopReason === 'content_filter') {
    return { reason: 'content_filter' }
  }
  return stopReason === 'incomplete' ? { reason: 'incomplete' } : null
}

export async function emitOpenAiResponsesSseStream(
  events: AsyncIterable<ModelFabricStreamEvent>,
  writeText: ModelFabricStreamWriteFn,
  options: ModelFabricStreamEmitterOptions
): Promise<ModelFabricIrUsage> {
  const usage = emptyIrUsage()
  const createdAt = Math.floor(Date.now() / 1000)
  let responseId = `resp_${Date.now()}`
  let model = options.model
  let started = false
  let seq = 0
  let idSeq = 0
  let nextOutputIndex = 0
  let stopReason: ModelFabricIrStopReason = 'end_turn'
  const blocks = new Map<string, ResponsesBlockState>()
  const outputSlots: (Record<string, unknown> | undefined)[] = []
  const outputTextSlots: (string | undefined)[] = []

  const emit = async (type: string, fields: Record<string, unknown>): Promise<void> => {
    await writeText(formatNamedSse(type, { type, sequence_number: seq++, ...fields }))
  }

  const baseResponse = (
    status: string,
    extra: Record<string, unknown> = {}
  ): Record<string, unknown> => ({
    id: responseId,
    object: 'response',
    created_at: createdAt,
    status,
    model,
    output: [],
    usage: null,
    ...extra
  })

  const ensureStarted = async (): Promise<void> => {
    if (started) {
      return
    }
    started = true
    await emit('response.created', { response: baseResponse('in_progress') })
    await emit('response.in_progress', { response: baseResponse('in_progress') })
  }

  const ctx: ResponsesItemEmitContext = {
    ensureStarted,
    allocateOutputIndex: () => nextOutputIndex++,
    emit,
    setOutputSlot: (index, item) => {
      outputSlots[index] = item
    },
    setOutputText: (index, text) => {
      outputTextSlots[index] = text
    },
    onThoughtSignature: options.onThoughtSignature
  }

  const makeBlock = (
    blockKey: string,
    blockKind: ModelFabricStreamBlockKind,
    init?: Partial<Extract<ModelFabricStreamEvent, { kind: 'block_start' }>>
  ): ResponsesBlockState => {
    const name = init?.name && init.name.length > 0 ? init.name : 'tool'
    const isCustom =
      blockKind === 'tool_call' &&
      (init?.callKind === 'custom' || options.customToolNames?.has(name) === true)
    const prefix =
      blockKind === 'thinking' ? 'rs' : blockKind === 'text' ? 'msg' : isCustom ? 'ctc' : 'fc'
    const n = idSeq++
    return {
      blockKey,
      blockKind,
      outputIndex: -1,
      itemId: init?.itemId && init.itemId.length > 0 ? init.itemId : `${prefix}_${responseId}_${n}`,
      callId: init?.callId && init.callId.length > 0 ? init.callId : `call_${n}`,
      ...(blockKind === 'tool_call' ? responsesToolCallName(name, options.toolGroups) : { name }),
      isCustom,
      phase: init?.phase,
      opened: false,
      closed: false,
      buf: ''
    }
  }

  for await (const ev of events) {
    switch (ev.kind) {
      case 'stream_start':
        responseId = ev.id || responseId
        model = ev.model || model
        if (ev.usage) {
          mergeStreamUsage(usage, ev.usage)
        }
        await ensureStarted()
        break
      case 'block_start':
        if (!blocks.has(ev.blockKey)) {
          const block = makeBlock(ev.blockKey, ev.blockKind, ev)
          blocks.set(ev.blockKey, block)
          if (block.blockKind === 'tool_call') {
            await openResponsesStreamBlock(ctx, block)
          }
        }
        break
      case 'block_delta': {
        if (!ev.text) {
          break
        }
        let block = blocks.get(ev.blockKey)
        if (!block) {
          const kind: ModelFabricStreamBlockKind =
            ev.deltaType === 'text'
              ? 'text'
              : ev.deltaType === 'tool_args'
                ? 'tool_call'
                : 'thinking'
          block = makeBlock(ev.blockKey, kind)
          blocks.set(ev.blockKey, block)
        }
        if (block.closed) {
          break
        }
        if (ev.deltaType === 'thinking' && block.blockKind === 'thinking') {
          await openResponsesStreamBlock(ctx, block)
          block.buf += ev.text
          await emit('response.reasoning_summary_text.delta', {
            item_id: block.itemId,
            output_index: block.outputIndex,
            summary_index: 0,
            delta: ev.text
          })
        } else if (ev.deltaType === 'text' && block.blockKind === 'text') {
          await openResponsesStreamBlock(ctx, block)
          block.buf += ev.text
          await emit('response.output_text.delta', {
            item_id: block.itemId,
            output_index: block.outputIndex,
            content_index: 0,
            delta: ev.text
          })
        } else if (ev.deltaType === 'tool_args' && block.blockKind === 'tool_call') {
          await openResponsesStreamBlock(ctx, block)
          block.buf += ev.text
          if (!block.isCustom) {
            await emit('response.function_call_arguments.delta', {
              item_id: block.itemId,
              output_index: block.outputIndex,
              delta: ev.text
            })
          }
        }
        break
      }
      case 'block_stop': {
        const block = blocks.get(ev.blockKey)
        if (block) {
          await closeResponsesStreamBlock(ctx, block, ev)
        }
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
      case 'stream_error': {
        const code = ev.code ?? 'api_error'
        if (started) {
          await emit('response.failed', {
            response: baseResponse('failed', {
              error: { code, message: ev.message },
              usage: encodeResponsesUsageObject(usage)
            })
          })
          return usage
        }
        await emit('error', { code, message: ev.message, param: null })
        return usage
      }
    }
  }

  await ensureStarted()
  for (const block of blocks.values()) {
    await closeResponsesStreamBlock(ctx, block)
  }
  const output = outputSlots.filter((item): item is Record<string, unknown> => item !== undefined)
  const incompleteDetails = incompleteDetailsFor(stopReason)
  await emit(incompleteDetails ? 'response.incomplete' : 'response.completed', {
    response: baseResponse(incompleteDetails ? 'incomplete' : 'completed', {
      incomplete_details: incompleteDetails,
      output,
      output_text: outputTextSlots.filter((t): t is string => t !== undefined).join(''),
      usage: encodeResponsesUsageObject(usage)
    })
  })
  return usage
}
