// Emits strictly sequential Anthropic Messages SSE frames from canonical streaming IR events.
import { mapIrStopToAnthropicStop } from './model-fabric-anthropic-response-codec'
import {
  emptyIrUsage,
  type ModelFabricIrStopReason,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import {
  formatNamedSse,
  mergeStreamUsage,
  type ModelFabricStreamBlockKind,
  type ModelFabricStreamEmitterOptions,
  type ModelFabricStreamEvent,
  type ModelFabricStreamWriteFn
} from './model-fabric-stream-ir-types'

type BlockDelta = {
  deltaType: 'thinking' | 'text' | 'tool_args' | 'thinking_signature'
  text: string
}

type BufferedBlock = {
  blockKey: string
  blockKind: ModelFabricStreamBlockKind
  callId: string
  name: string
  opened: boolean
  stopped: boolean
  emittedArgChunk: boolean
  emittedSignature: boolean
  deltas: BlockDelta[]
  stopSignature?: string
  stopSignedBy?: 'anthropic' | 'gemini'
  stopArgsJson?: string
}

function buildUsageFields(
  usage: ModelFabricIrUsage,
  outputTokens: number
): Record<string, unknown> {
  return {
    input_tokens: usage.inputTokens,
    output_tokens: outputTokens,
    ...(usage.cacheReadTokens > 0 ? { cache_read_input_tokens: usage.cacheReadTokens } : {}),
    ...(usage.cacheCreationTokens > 0
      ? { cache_creation_input_tokens: usage.cacheCreationTokens }
      : {})
  }
}

function startPayloadFor(block: BufferedBlock): Record<string, unknown> {
  switch (block.blockKind) {
    case 'thinking':
      return { type: 'thinking', thinking: '' }
    case 'text':
      return { type: 'text', text: '' }
    case 'tool_call':
      return { type: 'tool_use', id: block.callId, name: block.name, input: {} }
  }
}

function inferKindFromDelta(deltaType: BlockDelta['deltaType']): ModelFabricStreamBlockKind {
  return deltaType === 'text' ? 'text' : deltaType === 'tool_args' ? 'tool_call' : 'thinking'
}

export async function emitAnthropicSseStream(
  events: AsyncIterable<ModelFabricStreamEvent>,
  writeText: ModelFabricStreamWriteFn,
  options: ModelFabricStreamEmitterOptions
): Promise<ModelFabricIrUsage> {
  const usage = emptyIrUsage()
  let messageId = `msg_${Date.now()}`
  let model = options.model
  let messageStarted = false
  let nextIndex = 0
  let activeKey: string | null = null
  let activeIndex = -1
  let seenToolCalls = false
  let stopReason: ModelFabricIrStopReason = 'end_turn'
  let blockSeq = 0
  const blocks = new Map<string, BufferedBlock>()
  const pendingOrder: string[] = []

  const emit = (type: string, fields: Record<string, unknown> = {}) =>
    writeText(formatNamedSse(type, { type, ...fields }))

  const emitDelta = (delta: Record<string, unknown>) =>
    emit('content_block_delta', { index: activeIndex, delta })

  const ensureMessageStart = async (): Promise<void> => {
    if (messageStarted) {
      return
    }
    messageStarted = true
    await emit('message_start', {
      message: {
        id: messageId,
        type: 'message',
        role: 'assistant',
        model,
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: buildUsageFields(usage, 0)
      }
    })
  }

  const openBlock = async (block: BufferedBlock): Promise<void> => {
    if (block.opened) {
      return
    }
    await ensureMessageStart()
    block.opened = true
    activeIndex = nextIndex++
    await emit('content_block_start', { index: activeIndex, content_block: startPayloadFor(block) })
  }

  const writeDelta = async (block: BufferedBlock, delta: BlockDelta): Promise<void> => {
    if (!delta.text) {
      return
    }
    if (delta.deltaType === 'thinking' && block.blockKind === 'thinking') {
      await openBlock(block)
      await emitDelta({ type: 'thinking_delta', thinking: delta.text })
    } else if (delta.deltaType === 'thinking_signature' && block.blockKind === 'thinking') {
      await openBlock(block)
      block.emittedSignature = true
      await emitDelta({ type: 'signature_delta', signature: delta.text })
    } else if (delta.deltaType === 'text' && block.blockKind === 'text') {
      await openBlock(block)
      await emitDelta({ type: 'text_delta', text: delta.text })
    } else if (delta.deltaType === 'tool_args' && block.blockKind === 'tool_call') {
      await openBlock(block)
      block.emittedArgChunk = true
      await emitDelta({ type: 'input_json_delta', partial_json: delta.text })
    }
  }

  const closeActiveBlock = async (block: BufferedBlock): Promise<void> => {
    if (block.blockKind === 'tool_call') {
      await openBlock(block)
      if (!block.emittedArgChunk) {
        block.emittedArgChunk = true
        const partial =
          block.stopArgsJson && block.stopArgsJson.length > 0 ? block.stopArgsJson : '{}'
        await emitDelta({ type: 'input_json_delta', partial_json: partial })
      }
    } else if (
      block.blockKind === 'thinking' &&
      !block.emittedSignature &&
      block.stopSignedBy === 'anthropic' &&
      block.stopSignature
    ) {
      await openBlock(block)
      block.emittedSignature = true
      await emitDelta({ type: 'signature_delta', signature: block.stopSignature })
    }
    if (block.opened) {
      await emit('content_block_stop', { index: activeIndex })
    }
    blocks.delete(block.blockKey)
    activeKey = null
    activeIndex = -1
  }

  const drainPending = async (forceClose: boolean): Promise<void> => {
    while (activeKey === null && pendingOrder.length > 0) {
      const next = blocks.get(pendingOrder.shift()!)
      if (!next) {
        continue
      }
      activeKey = next.blockKey
      if (next.blockKind === 'tool_call') {
        await openBlock(next)
      }
      for (const delta of next.deltas) {
        await writeDelta(next, delta)
      }
      next.deltas.length = 0
      if (next.stopped || forceClose) {
        await closeActiveBlock(next)
      }
    }
  }

  const registerBlock = (
    blockKey: string,
    blockKind: ModelFabricStreamBlockKind,
    callId?: string,
    name?: string
  ): BufferedBlock => {
    const block: BufferedBlock = {
      blockKey,
      blockKind,
      callId: callId && callId.length > 0 ? callId : `toolu_${blockSeq++}`,
      name: name && name.length > 0 ? name : 'tool',
      opened: false,
      stopped: false,
      emittedArgChunk: false,
      emittedSignature: false,
      deltas: []
    }
    if (blockKind === 'tool_call') {
      seenToolCalls = true
    }
    blocks.set(blockKey, block)
    if (activeKey === null) {
      activeKey = blockKey
    } else {
      pendingOrder.push(blockKey)
    }
    return block
  }

  for await (const ev of events) {
    switch (ev.kind) {
      case 'stream_start':
        messageId = ev.id || messageId
        model = ev.model || model
        if (ev.usage) {
          mergeStreamUsage(usage, ev.usage)
        }
        await ensureMessageStart()
        break
      case 'block_start':
        if (!blocks.has(ev.blockKey)) {
          const block = registerBlock(ev.blockKey, ev.blockKind, ev.callId, ev.name)
          if (activeKey === ev.blockKey && block.blockKind === 'tool_call') {
            await openBlock(block)
          }
        }
        break
      case 'block_delta': {
        if (!ev.text) {
          break
        }
        const block =
          blocks.get(ev.blockKey) ?? registerBlock(ev.blockKey, inferKindFromDelta(ev.deltaType))
        const delta: BlockDelta = { deltaType: ev.deltaType, text: ev.text }
        if (activeKey === ev.blockKey) {
          await writeDelta(block, delta)
        } else {
          block.deltas.push(delta)
        }
        break
      }
      case 'block_stop': {
        const block = blocks.get(ev.blockKey)
        if (!block) {
          break
        }
        if (block.blockKind === 'tool_call' && ev.thoughtSignature) {
          options.onThoughtSignature?.(block.callId, ev.thoughtSignature)
        }
        block.stopped = true
        block.stopSignature = ev.signature
        block.stopSignedBy = ev.signedBy
        block.stopArgsJson = ev.argsJson
        if (activeKey === ev.blockKey) {
          await closeActiveBlock(block)
          await drainPending(false)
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
      case 'stream_error':
        await emit('error', { error: { type: 'api_error', message: ev.message } })
        return usage
    }
  }

  await ensureMessageStart()
  const active = activeKey !== null ? blocks.get(activeKey) : undefined
  if (active) {
    await closeActiveBlock(active)
  }
  await drainPending(true)
  const finalStop: ModelFabricIrStopReason =
    stopReason === 'end_turn' && seenToolCalls ? 'tool_use' : stopReason
  await emit('message_delta', {
    delta: { stop_reason: mapIrStopToAnthropicStop(finalStop), stop_sequence: null },
    usage: buildUsageFields(usage, usage.outputTokens)
  })
  await emit('message_stop')
  return usage
}
