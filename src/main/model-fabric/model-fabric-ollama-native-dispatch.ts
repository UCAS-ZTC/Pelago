// Dispatches IR requests to Ollama's native `/api/chat` endpoint with 404/405 fallback to OpenAI-compatible `/v1/chat/completions`.
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import type { InProcessModelFabricDispatchDeps } from './model-fabric-inprocess-body'
import type { ModelFabricIrRequest } from './model-fabric-ir-types'
import {
  deriveOllamaNativeChatUrl,
  encodeIrToOllamaNativeChat
} from './model-fabric-ollama-native'
import type { ActiveKeySecret } from './model-fabric-provider-store'
import { dispatchWithKeyFailover } from './model-fabric-upstream-dispatch'

export async function tryDispatchOllamaNativeChat(args: {
  provider: ModelFabricProvider
  keys: readonly ActiveKeySecret[]
  effectiveIr: ModelFabricIrRequest
  modelId: string
  stream: boolean
  signal: AbortSignal
  deps: Pick<
    InProcessModelFabricDispatchDeps,
    'cooldowns' | 'health' | 'fetchUpstream' | 'store' | 'affinity'
  >
  keyOpts: Record<string, unknown>
  approxInputTokens: number
  skipPaceWait: boolean
}): Promise<Awaited<ReturnType<typeof dispatchWithKeyFailover>> | null> {
  const nativeUrl = deriveOllamaNativeChatUrl(args.provider.baseUrl)
  if (!nativeUrl) {
    return null
  }
  const nativeEncoded = encodeIrToOllamaNativeChat(args.effectiveIr, args.modelId)
  const nativeTry = await dispatchWithKeyFailover({
    provider: args.provider,
    keys: args.keys,
    url: nativeUrl,
    method: 'POST',
    extraHeaders: {
      'content-type': 'application/json',
      accept: args.stream ? 'application/x-ndjson, application/json' : 'application/json'
    },
    body: Buffer.from(JSON.stringify(nativeEncoded), 'utf8'),
    signal: args.signal,
    cooldowns: args.deps.cooldowns,
    health: args.deps.health,
    ...args.keyOpts,
    approxInputTokens: args.approxInputTokens,
    skipPaceWait: args.skipPaceWait,
    connectTimeoutMs: 120_000,
    fetchUpstream: args.deps.fetchUpstream,
    onLearnedAuthHeader: (mode) =>
      args.deps.store.recordLearnedAuthHeader(args.provider.id, mode, {
        baseUrl: args.provider.baseUrl,
        protocol: args.provider.protocol
      }),
    onAuthFailureKey: (keyId) => args.deps.affinity.invalidateKey(args.provider.id, keyId)
  })
  if (
    nativeTry.response.status === 404 ||
    nativeTry.response.status === 405 ||
    nativeTry.response.status === 501
  ) {
    await nativeTry.response.body?.cancel().catch(() => undefined)
    return null
  }
  return nativeTry
}
