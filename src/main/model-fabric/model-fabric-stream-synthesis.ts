// Stream error redaction & JSON-to-IR stream event synthesis helpers for Model Fabric protocol bridge.
import { redactSecretsFromText } from './model-fabric-auth-headers'
import type { ModelFabricIrResponse } from './model-fabric-ir-types'
import type { ModelFabricStreamEvent } from './model-fabric-stream-ir-types'

export async function* redactStreamErrors(
  events: AsyncIterable<ModelFabricStreamEvent>,
  secrets: readonly string[]
): AsyncGenerator<ModelFabricStreamEvent> {
  try {
    for await (const ev of events) {
      yield ev.kind === 'stream_error'
        ? { ...ev, message: redactSecretsFromText(ev.message, secrets) }
        : ev
    }
  } catch (error) {
    if (error instanceof Error) {
      const safeMsg = redactSecretsFromText(error.message, secrets)
      if (safeMsg !== error.message) {
        const wrapped = new Error(safeMsg)
        wrapped.name = error.name
        throw wrapped
      }
    }
    throw error
  }
}

export async function* irResponseToStreamEvents(
  ir: ModelFabricIrResponse
): AsyncGenerator<ModelFabricStreamEvent> {
  yield { kind: 'stream_start', id: ir.id, model: ir.model, usage: ir.usage }
  let seq = 0
  for (const part of ir.parts) {
    const blockKey = `syn:${seq++}`
    if (part.kind === 'thinking') {
      yield { kind: 'block_start', blockKey, blockKind: 'thinking', itemId: part.itemId }
      if (part.text) {
        yield { kind: 'block_delta', blockKey, deltaType: 'thinking', text: part.text }
      }
      yield {
        kind: 'block_stop',
        blockKey,
        ...(part.signature ? { signature: part.signature, signedBy: part.signedBy } : {}),
        ...(part.sealed ? { sealed: part.sealed, sealedBy: part.sealedBy } : {})
      }
    } else if (part.kind === 'text') {
      yield { kind: 'block_start', blockKey, blockKind: 'text', phase: part.phase }
      if (part.text) {
        yield { kind: 'block_delta', blockKey, deltaType: 'text', text: part.text }
      }
      yield {
        kind: 'block_stop',
        blockKey,
        ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {})
      }
    } else if (part.kind === 'tool_call') {
      const callKind = part.callKind === 'custom' ? 'custom' : 'function'
      yield {
        kind: 'block_start',
        blockKey,
        blockKind: 'tool_call',
        callId: part.id,
        itemId: part.itemId,
        name: part.name,
        callKind
      }
      if (part.argsJson) {
        yield { kind: 'block_delta', blockKey, deltaType: 'tool_args', text: part.argsJson }
      }
      yield {
        kind: 'block_stop',
        blockKey,
        argsJson: part.argsJson,
        ...(part.thoughtSignature ? { thoughtSignature: part.thoughtSignature } : {})
      }
    }
  }
  yield { kind: 'stream_end', stopReason: ir.stopReason, usage: ir.usage }
}
