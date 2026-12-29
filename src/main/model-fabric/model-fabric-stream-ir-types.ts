// Hub-and-spoke canonical streaming IR events & SSE formatting shared by all 4 parsers/emitters.
import type { ModelFabricCacheSignal } from './model-fabric-cache-signal'
import type { ModelFabricProtocol } from '../../shared/model-fabric/model-fabric-identifiers'
import type {
  ModelFabricIrStopReason,
  ModelFabricIrUsage,
  ModelFabricToolGroup
} from './model-fabric-ir-types'

export type ModelFabricStreamBlockKind = 'thinking' | 'text' | 'tool_call'

export type ModelFabricStreamEvent =
  | { kind: 'stream_start'; id: string; model: string; usage?: Partial<ModelFabricIrUsage> }
  | {
      kind: 'block_start'
      blockKey: string
      blockKind: ModelFabricStreamBlockKind
      callId?: string
      itemId?: string
      name?: string
      callKind?: 'function' | 'custom'
      phase?: 'commentary' | 'final_answer'
    }
  | {
      kind: 'block_delta'
      blockKey: string
      deltaType: 'thinking' | 'text' | 'tool_args' | 'thinking_signature'
      text: string
    }
  | {
      kind: 'block_stop'
      blockKey: string
      signature?: string
      signedBy?: 'anthropic' | 'gemini'
      sealed?: Record<string, unknown>
      sealedBy?: 'anthropic' | 'openai-responses'
      thoughtSignature?: string
      argsJson?: string
    }
  | { kind: 'usage_delta'; usage: Partial<ModelFabricIrUsage>; cumulativePrompt?: boolean }
  | { kind: 'stream_end'; stopReason: ModelFabricIrStopReason; usage?: ModelFabricIrUsage }
  | { kind: 'stream_error'; message: string; status?: number; code?: string }

export type ModelFabricStreamParserOptions = {
  model: string
  signal?: AbortSignal
  stallMs?: number
  onCacheSignal?: (signal: ModelFabricCacheSignal) => void
  allowedToolNames?: ReadonlySet<string>
}

/** What a reply must know of the request's tools to call them back in the form they came in. */
export type ModelFabricReplyToolForms = {
  customToolNames?: ReadonlySet<string>
  toolGroups?: ReadonlyMap<string, ModelFabricToolGroup>
}

export type ModelFabricStreamEmitterOptions = ModelFabricReplyToolForms & {
  model: string
  onThoughtSignature?: (callId: string, signature: string) => void
}

export type ModelFabricStreamWriteFn = (text: string) => void | Promise<void>

export type ModelFabricStreamParserFn = (
  body: ReadableStream<Uint8Array>,
  options: ModelFabricStreamParserOptions
) => AsyncGenerator<ModelFabricStreamEvent>

export type ModelFabricStreamEmitterFn = (
  events: AsyncIterable<ModelFabricStreamEvent>,
  writeText: ModelFabricStreamWriteFn,
  options: ModelFabricStreamEmitterOptions
) => Promise<ModelFabricIrUsage>

export function formatNamedSse(event: string, payload: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`
}

export function formatDataSse(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`
}

/** Merges partial usage updates without double-counting late cached-token counts on cumulative protocols. */
export function mergeStreamUsage(
  target: ModelFabricIrUsage,
  sample: Partial<ModelFabricIrUsage>,
  cumulativePrompt = false
): void {
  if (cumulativePrompt) {
    const sampleIn = sample.inputTokens ?? 0
    const sampleCached = sample.cacheReadTokens ?? 0
    const maxPrompt = Math.max(target.inputTokens + target.cacheReadTokens, sampleIn + sampleCached)
    target.cacheReadTokens = Math.max(target.cacheReadTokens, sampleCached)
    target.inputTokens = Math.max(0, maxPrompt - target.cacheReadTokens)
  } else {
    if (sample.inputTokens !== undefined && sample.inputTokens > target.inputTokens) {
      target.inputTokens = sample.inputTokens
    }
    if (sample.cacheReadTokens !== undefined && sample.cacheReadTokens > target.cacheReadTokens) {
      target.cacheReadTokens = sample.cacheReadTokens
    }
  }
  if (sample.outputTokens !== undefined && sample.outputTokens > target.outputTokens) {
    target.outputTokens = sample.outputTokens
  }
  if (
    sample.cacheCreationTokens !== undefined &&
    sample.cacheCreationTokens > target.cacheCreationTokens
  ) {
    target.cacheCreationTokens = sample.cacheCreationTokens
  }
}

export function isCumulativePromptProtocol(protocol: ModelFabricProtocol): boolean {
  return protocol === 'gemini' || protocol === 'openai-chat'
}

/** Bounded LRU per-session-token cache mapping Gemini `callId` -> opaque `thoughtSignature`. */
export class SessionThoughtSignatureStore {
  private readonly byToken = new Map<string, Map<string, string>>()
  private readonly maxPerSession: number
  private readonly maxSessions: number

  constructor(maxPerSession = 512, maxSessions = 512) {
    this.maxPerSession = Math.max(
      1,
      Number.isFinite(maxPerSession) ? Math.floor(maxPerSession) : 512
    )
    this.maxSessions = Math.max(1, Number.isFinite(maxSessions) ? Math.floor(maxSessions) : 512)
  }

  set(token: string, callId: string, signature: string): void {
    if (!token || !callId || !signature || signature.length > 65_536) {
      return
    }
    let map = this.byToken.get(token)
    if (map) {
      this.byToken.delete(token)
    } else {
      if (this.byToken.size >= this.maxSessions) {
        const oldestSession = this.byToken.keys().next().value
        if (oldestSession !== undefined) {
          this.byToken.delete(oldestSession)
        }
      }
      map = new Map()
    }
    this.byToken.set(token, map)
    if (map.has(callId)) {
      map.delete(callId)
    } else if (map.size >= this.maxPerSession) {
      const oldest = map.keys().next().value
      if (oldest !== undefined) {
        map.delete(oldest)
      }
    }
    map.set(callId, signature)
  }

  get(token: string, callId: string): string | undefined {
    const map = this.byToken.get(token)
    if (!map) {
      return undefined
    }
    this.byToken.delete(token)
    this.byToken.set(token, map)
    return map.get(callId)
  }

  deleteSession(token: string): void {
    this.byToken.delete(token)
  }

  clear(): void {
    this.byToken.clear()
  }
}
