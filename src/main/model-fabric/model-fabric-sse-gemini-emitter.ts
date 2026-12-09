// Emits Gemini GenerateContent SSE frames from canonical streaming IR events.
import {
  encodeGeminiUsageMetadata,
  mapIrStopToGeminiFinish
} from './model-fabric-gemini-response-codec'
import {
  emptyIrUsage,
  type ModelFabricIrStopReason,
  type ModelFabricIrUsage
} from './model-fabric-ir-types'
import { parseToolArgsObject } from './model-fabric-ir-normalization'
import {
  formatDataSse,
  mergeStreamUsage,
  type ModelFabricStreamEmitterOptions,
  type ModelFabricStreamEvent,
  type ModelFabricStreamWriteFn
} from './model-fabric-stream-ir-types'

type GeminiToolBuffer = {
  callId: string
  name: string
  argsBuf: string
  flushed: boolean
}

export async function emitGeminiSseStream(
  events: AsyncIterable<ModelFabricStreamEvent>,
  writeText: ModelFabricStreamWriteFn,
  options: ModelFabricStreamEmitterOptions
): Promise<ModelFabricIrUsage> {
  const usage = emptyIrUsage()
  let responseId = `gem_${Date.now()}`
  let modelVersion = options.model
  let stopReason: ModelFabricIrStopReason = 'end_turn'
  let toolSeq = 0
  let seenToolCalls = false
  const usedCallIds = new Set<string>()
  const toolBuffers = new Map<string, GeminiToolBuffer>()
  const blockKinds = new Map<string, 'thinking' | 'text' | 'tool_call'>()

  const allocateCallId = (preferred?: string): string => {
    if (preferred && preferred.length > 0 && !usedCallIds.has(preferred)) {
      usedCallIds.add(preferred)
      return preferred
    }
    let candidate = `call_gem_${toolSeq++}`
    while (usedCallIds.has(candidate)) {
      candidate = `call_gem_${toolSeq++}`
    }
    usedCallIds.add(candidate)
    return candidate
  }

  const writeParts = async (
    parts: Record<string, unknown>[],
    extra: Record<string, unknown> = {}
  ): Promise<void> => {
    await writeText(
      formatDataSse({
        responseId,
        modelVersion,
        candidates: [{ index: 0, content: { role: 'model', parts }, ...extra }]
      })
    )
  }

  const flushTool = async (
    buf: GeminiToolBuffer,
    argsJson?: string,
    thoughtSignature?: string
  ): Promise<void> => {
    if (buf.flushed) {
      return
    }
    buf.flushed = true
    if (thoughtSignature) {
      options.onThoughtSignature?.(buf.callId, thoughtSignature)
    }
    const args = parseToolArgsObject(buf.argsBuf || argsJson || '{}')
    await writeParts([
      {
        functionCall: { id: buf.callId, name: buf.name, args },
        ...(thoughtSignature ? { thoughtSignature } : {})
      }
    ])
  }

  for await (const ev of events) {
    switch (ev.kind) {
      case 'stream_start':
        if (ev.id) {
          responseId = ev.id
        }
        if (ev.model) {
          modelVersion = ev.model
        }
        if (ev.usage) {
          mergeStreamUsage(usage, ev.usage)
        }
        break
      case 'block_start':
        blockKinds.set(ev.blockKey, ev.blockKind)
        if (ev.blockKind === 'tool_call' && !toolBuffers.has(ev.blockKey)) {
          seenToolCalls = true
          toolBuffers.set(ev.blockKey, {
            callId: allocateCallId(ev.callId),
            name: ev.name && ev.name.length > 0 ? ev.name : 'tool',
            argsBuf: '',
            flushed: false
          })
        }
        break
      case 'block_delta':
        if (!ev.text) {
          break
        }
        if (ev.deltaType === 'thinking') {
          await writeParts([{ thought: true, text: ev.text }])
        } else if (ev.deltaType === 'text') {
          await writeParts([{ text: ev.text }])
        } else if (ev.deltaType === 'tool_args') {
          let buf = toolBuffers.get(ev.blockKey)
          if (!buf) {
            seenToolCalls = true
            buf = {
              callId: allocateCallId(),
              name: 'tool',
              argsBuf: '',
              flushed: false
            }
            toolBuffers.set(ev.blockKey, buf)
          }
          buf.argsBuf += ev.text
        }
        break
      case 'block_stop': {
        const buf = toolBuffers.get(ev.blockKey)
        if (buf) {
          await flushTool(buf, ev.argsJson, ev.thoughtSignature)
          break
        }
        const kind = blockKinds.get(ev.blockKey)
        if (kind === 'thinking' && ev.signedBy === 'gemini' && ev.signature) {
          await writeParts([{ thought: true, text: '', thoughtSignature: ev.signature }])
        } else if (kind === 'text' && ev.thoughtSignature) {
          await writeParts([{ text: '', thoughtSignature: ev.thoughtSignature }])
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
        await writeText(
          formatDataSse({
            error: {
              code: ev.status ?? 502,
              message: ev.message,
              status: ev.code ?? 'INTERNAL'
            }
          })
        )
        return usage
    }
  }

  for (const buf of toolBuffers.values()) {
    await flushTool(buf)
  }
  const finalStop: ModelFabricIrStopReason =
    stopReason === 'end_turn' && seenToolCalls ? 'tool_use' : stopReason
  await writeText(
    formatDataSse({
      responseId,
      modelVersion,
      candidates: [
        {
          index: 0,
          content: { role: 'model', parts: [] },
          finishReason: mapIrStopToGeminiFinish(finalStop)
        }
      ],
      usageMetadata: encodeGeminiUsageMetadata(usage)
    })
  )
  return usage
}
