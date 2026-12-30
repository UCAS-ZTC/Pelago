// Item open/close frame transitions for the OpenAI Responses API SSE emitter.
import { unwrapCustomToolInput } from './model-fabric-ir-normalization'
import type {
  ModelFabricStreamBlockKind,
  ModelFabricStreamEvent
} from './model-fabric-stream-ir-types'

export type ResponsesBlockState = {
  blockKey: string
  blockKind: ModelFabricStreamBlockKind
  outputIndex: number
  itemId: string
  callId: string
  name: string
  /** The group the tool came in; Codex takes a call back only when it is named. */
  namespace?: string
  isCustom: boolean
  phase?: 'commentary' | 'final_answer'
  opened: boolean
  closed: boolean
  buf: string
}

export type ResponsesItemEmitContext = {
  ensureStarted: () => Promise<void>
  allocateOutputIndex: () => number
  emit: (type: string, fields: Record<string, unknown>) => Promise<void>
  setOutputSlot: (index: number, item: Record<string, unknown>) => void
  setOutputText: (index: number, text: string) => void
  onThoughtSignature?: (callId: string, signature: string) => void
}

export async function openResponsesStreamBlock(
  ctx: ResponsesItemEmitContext,
  block: ResponsesBlockState
): Promise<void> {
  if (block.opened) {
    return
  }
  await ctx.ensureStarted()
  block.opened = true
  block.outputIndex = ctx.allocateOutputIndex()
  if (block.blockKind === 'thinking') {
    await ctx.emit('response.output_item.added', {
      output_index: block.outputIndex,
      item: { id: block.itemId, type: 'reasoning', status: 'in_progress', summary: [] }
    })
    await ctx.emit('response.reasoning_summary_part.added', {
      item_id: block.itemId,
      output_index: block.outputIndex,
      summary_index: 0,
      part: { type: 'summary_text', text: '' }
    })
  } else if (block.blockKind === 'text') {
    await ctx.emit('response.output_item.added', {
      output_index: block.outputIndex,
      item: {
        id: block.itemId,
        type: 'message',
        role: 'assistant',
        status: 'in_progress',
        ...(block.phase ? { phase: block.phase } : {}),
        content: []
      }
    })
    await ctx.emit('response.content_part.added', {
      item_id: block.itemId,
      output_index: block.outputIndex,
      content_index: 0,
      part: { type: 'output_text', text: '', annotations: [] }
    })
  } else if (block.isCustom) {
    await ctx.emit('response.output_item.added', {
      output_index: block.outputIndex,
      item: {
        id: block.itemId,
        type: 'custom_tool_call',
        status: 'in_progress',
        call_id: block.callId,
        name: block.name,
        ...(block.namespace ? { namespace: block.namespace } : {}),
        input: ''
      }
    })
  } else {
    await ctx.emit('response.output_item.added', {
      output_index: block.outputIndex,
      item: {
        id: block.itemId,
        type: 'function_call',
        status: 'in_progress',
        call_id: block.callId,
        name: block.name,
        ...(block.namespace ? { namespace: block.namespace } : {}),
        arguments: ''
      }
    })
  }
}

export async function closeResponsesStreamBlock(
  ctx: ResponsesItemEmitContext,
  block: ResponsesBlockState,
  stop?: Extract<ModelFabricStreamEvent, { kind: 'block_stop' }>
): Promise<void> {
  if (block.closed) {
    return
  }
  block.closed = true
  if (block.blockKind === 'tool_call' && stop?.thoughtSignature) {
    ctx.onThoughtSignature?.(block.callId, stop.thoughtSignature)
  }
  if (block.blockKind === 'thinking') {
    if (stop?.sealed && stop.sealedBy === 'openai-responses') {
      await ctx.ensureStarted()
      const idx = block.opened ? block.outputIndex : ctx.allocateOutputIndex()
      const sealedItem = { ...stop.sealed }
      if (!block.opened) {
        await ctx.emit('response.output_item.added', { output_index: idx, item: sealedItem })
      } else {
        const part = { type: 'summary_text', text: block.buf }
        await ctx.emit('response.reasoning_summary_text.done', {
          item_id: block.itemId,
          output_index: idx,
          summary_index: 0,
          text: block.buf
        })
        await ctx.emit('response.reasoning_summary_part.done', {
          item_id: block.itemId,
          output_index: idx,
          summary_index: 0,
          part
        })
      }
      await ctx.emit('response.output_item.done', { output_index: idx, item: sealedItem })
      ctx.setOutputSlot(idx, sealedItem)
      return
    }
    if (!block.opened) {
      return
    }
    const part = { type: 'summary_text', text: block.buf }
    await ctx.emit('response.reasoning_summary_text.done', {
      item_id: block.itemId,
      output_index: block.outputIndex,
      summary_index: 0,
      text: block.buf
    })
    await ctx.emit('response.reasoning_summary_part.done', {
      item_id: block.itemId,
      output_index: block.outputIndex,
      summary_index: 0,
      part
    })
    const item = { id: block.itemId, type: 'reasoning', status: 'completed', summary: [part] }
    await ctx.emit('response.output_item.done', { output_index: block.outputIndex, item })
    ctx.setOutputSlot(block.outputIndex, item)
    return
  }
  if (block.blockKind === 'text') {
    if (!block.opened) {
      return
    }
    const part = { type: 'output_text', text: block.buf, annotations: [] }
    ctx.setOutputText(block.outputIndex, block.buf)
    await ctx.emit('response.output_text.done', {
      item_id: block.itemId,
      output_index: block.outputIndex,
      content_index: 0,
      text: block.buf
    })
    await ctx.emit('response.content_part.done', {
      item_id: block.itemId,
      output_index: block.outputIndex,
      content_index: 0,
      part
    })
    const item = {
      id: block.itemId,
      type: 'message',
      role: 'assistant',
      status: 'completed',
      ...(block.phase ? { phase: block.phase } : {}),
      content: [part]
    }
    await ctx.emit('response.output_item.done', { output_index: block.outputIndex, item })
    ctx.setOutputSlot(block.outputIndex, item)
    return
  }
  await openResponsesStreamBlock(ctx, block)
  if (block.isCustom) {
    const rawInput = unwrapCustomToolInput(block.buf || stop?.argsJson || '', block.name)
    if (rawInput.length > 0) {
      await ctx.emit('response.custom_tool_call_input.delta', {
        item_id: block.itemId,
        output_index: block.outputIndex,
        delta: rawInput
      })
    }
    await ctx.emit('response.custom_tool_call_input.done', {
      item_id: block.itemId,
      output_index: block.outputIndex,
      input: rawInput
    })
    const item = {
      id: block.itemId,
      type: 'custom_tool_call',
      status: 'completed',
      call_id: block.callId,
      name: block.name,
      ...(block.namespace ? { namespace: block.namespace } : {}),
      input: rawInput
    }
    await ctx.emit('response.output_item.done', { output_index: block.outputIndex, item })
    ctx.setOutputSlot(block.outputIndex, item)
    return
  }
  const finalArgs = block.buf || stop?.argsJson || '{}'
  if (!block.buf) {
    await ctx.emit('response.function_call_arguments.delta', {
      item_id: block.itemId,
      output_index: block.outputIndex,
      delta: finalArgs
    })
  }
  await ctx.emit('response.function_call_arguments.done', {
    item_id: block.itemId,
    output_index: block.outputIndex,
    name: block.name,
    arguments: finalArgs
  })
  const item = {
    id: block.itemId,
    type: 'function_call',
    status: 'completed',
    call_id: block.callId,
    name: block.name,
    ...(block.namespace ? { namespace: block.namespace } : {}),
    arguments: finalArgs
  }
  await ctx.emit('response.output_item.done', { output_index: block.outputIndex, item })
  ctx.setOutputSlot(block.outputIndex, item)
}
