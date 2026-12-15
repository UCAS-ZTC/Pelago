// In-process OpenAI-compatible Model Fabric avatar generation (`POST /v1/images/generations`).
import type {
  AvatarGenerationFailure,
  GeneratedAvatarImage
} from '../../shared/avatar-generation/avatar-generation-contract'
import { MAX_BOT_AVATAR_SOURCE_BYTES } from '../../shared/bot-avatar'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { normalizeProviderBaseUrl } from '../../shared/model-fabric/model-fabric-url-normalization'
import { readBoundedResponseBuffer } from '../model-fabric/model-fabric-gateway-http'
import { isJsonRecord } from '../model-fabric/model-fabric-ir-types'
import { KeyCooldownTracker } from '../model-fabric/model-fabric-key-cooldown'
import {
  createGuardedUpstreamFetch,
  type UpstreamFetchFn
} from '../model-fabric/model-fabric-pinned-fetch'
import {
  getHostModelFabricProviderStore,
  type ModelFabricProviderStore
} from '../model-fabric/model-fabric-provider-store'
import { dispatchWithKeyFailover } from '../model-fabric/model-fabric-upstream-dispatch'

const IMAGE_GEN_TIMEOUT_MS = 120_000
const MAX_JSON_RESPONSE_BYTES = 24 * 1024 * 1024
const IMAGE_MODEL_PATTERN =
  /^(?:gpt-image|dall-e|flux|grok-2-image|imagen|sdxl|stable-diffusion|qwen-image|kolors)|(?:^|[-_/])image(?:[-_/.]|$)/i

export type ModelFabricAvatarOutcome =
  | { ok: true; image: GeneratedAvatarImage }
  | { ok: false; error: AvatarGenerationFailure }

function isOpenAiCompatibleProvider(provider: ModelFabricProvider): boolean {
  return (
    provider.enabled &&
    (provider.protocol === 'openai-chat' || provider.protocol === 'openai-responses') &&
    (provider.authHeaderMode === 'none' || provider.keys.some((k) => k.enabled))
  )
}

function explicitImageModelOf(provider: ModelFabricProvider): string | null {
  const hit = provider.models.find(
    (m) => m.enabled !== false && m.id.trim().length > 0 && IMAGE_MODEL_PATTERN.test(m.id.trim())
  )
  return hit ? hit.id.trim() : null
}

function isOfficialOpenAiProvider(provider: ModelFabricProvider): boolean {
  if (provider.presetId === 'openai') {
    return true
  }
  try {
    return new URL(provider.baseUrl).hostname.toLowerCase() === 'api.openai.com'
  } catch {
    return false
  }
}

/** Finds the highest-priority enabled OpenAI / OpenAI-compatible Model Fabric provider for image generation. */
export async function findModelFabricImageProvider(
  store: Pick<ModelFabricProviderStore, 'listProviders'> = getHostModelFabricProviderStore()
): Promise<ModelFabricProvider | null> {
  let snapshot: Awaited<ReturnType<ModelFabricProviderStore['listProviders']>>
  try {
    snapshot = await store.listProviders()
  } catch {
    return null
  }
  const eligible = snapshot.providers.filter(isOpenAiCompatibleProvider)
  if (eligible.length === 0) {
    return null
  }
  const withExplicitModel = eligible.find((p) => explicitImageModelOf(p) !== null)
  if (withExplicitModel) {
    return withExplicitModel
  }
  const officialOpenAi = eligible.find(isOfficialOpenAiProvider)
  return officialOpenAi ?? null
}

export async function isModelFabricAvatarGenerationReady(
  store?: Pick<ModelFabricProviderStore, 'listProviders'>
): Promise<boolean> {
  return (await findModelFabricImageProvider(store)) !== null
}

function candidateImageModels(provider: ModelFabricProvider): string[] {
  const explicit = explicitImageModelOf(provider)
  if (explicit) {
    return [explicit]
  }
  return ['gpt-image-1', 'dall-e-3']
}

function detectImageMimeType(buf: Buffer): string | null {
  if (buf.byteLength < 12) {
    return null
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png'
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg'
  }
  // WebP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'image/webp'
  }
  return null
}

function decodeBase64Avatar(rawB64: string): GeneratedAvatarImage | null {
  const trimmed = rawB64.trim()
  if (!trimmed) {
    return null
  }
  const bytes = Buffer.from(trimmed, 'base64')
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_BOT_AVATAR_SOURCE_BYTES) {
    return null
  }
  const mimeType = detectImageMimeType(bytes)
  if (!mimeType) {
    return null
  }
  return { mimeType, base64: bytes.toString('base64') }
}

function buildImagesGenerationsUrl(provider: ModelFabricProvider): string | null {
  const normalized = normalizeProviderBaseUrl(provider.baseUrl, provider.protocol)
  if (!normalized.ok) {
    return null
  }
  return `${normalized.normalized.replace(/\/+$/, '')}/images/generations`
}

function classifyHttpFailure(status: number): AvatarGenerationFailure {
  if (status === 401 || status === 403) {
    return 'signed-out'
  }
  if (status === 429) {
    return 'usage-limit'
  }
  return 'failed'
}

/** Generates a square avatar image via Model Fabric OpenAI-compatible `POST /v1/images/generations`. */
export async function generateAvatarViaModelFabric(input: {
  prompt: string
  signal: AbortSignal
  store?: ModelFabricProviderStore
  fetchUpstream?: UpstreamFetchFn
}): Promise<ModelFabricAvatarOutcome> {
  if (input.signal.aborted) {
    return { ok: false, error: 'canceled' }
  }
  const store = input.store ?? getHostModelFabricProviderStore()
  const provider = await findModelFabricImageProvider(store)
  if (!provider) {
    return { ok: false, error: 'unavailable' }
  }
  const endpointUrl = buildImagesGenerationsUrl(provider)
  if (!endpointUrl) {
    return { ok: false, error: 'failed' }
  }
  const keys =
    provider.authHeaderMode === 'none'
      ? []
      : await store.resolveActiveKeySecrets(provider.id).catch(() => [])
  if (provider.authHeaderMode !== 'none' && keys.length === 0) {
    return { ok: false, error: 'signed-out' }
  }

  const timeoutCtrl = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    timeoutCtrl.abort(new Error('Model Fabric image generation timed out.'))
  }, IMAGE_GEN_TIMEOUT_MS)
  timer.unref?.()
  const combinedSignal = AbortSignal.any([input.signal, timeoutCtrl.signal])
  const fetchUpstream = input.fetchUpstream ?? createGuardedUpstreamFetch()
  const cooldowns = new KeyCooldownTracker()
  const models = candidateImageModels(provider)

  try {
    let lastError: AvatarGenerationFailure = 'failed'
    for (let i = 0; i < models.length; i += 1) {
      if (input.signal.aborted) {
        return { ok: false, error: 'canceled' }
      }
      const model = models[i]!
      const bodyObj: Record<string, unknown> = {
        model,
        prompt: input.prompt,
        n: 1,
        size: '1024x1024'
      }
      // OpenAI `gpt-image-*` returns base64 by default and rejects `response_format`.
      if (!model.toLowerCase().startsWith('gpt-image')) {
        bodyObj.response_format = 'b64_json'
      }
      const dispatched = await dispatchWithKeyFailover({
        provider,
        keys,
        url: endpointUrl,
        method: 'POST',
        extraHeaders: {
          'content-type': 'application/json',
          accept: 'application/json'
        },
        body: Buffer.from(JSON.stringify(bodyObj), 'utf8'),
        signal: combinedSignal,
        cooldowns,
        fetchUpstream,
        onLearnedAuthHeader: (mode) =>
          store.recordLearnedAuthHeader(provider.id, mode, {
            baseUrl: provider.baseUrl,
            protocol: provider.protocol
          })
      })
      const { response } = dispatched
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined)
        const hasFallbackModel = i + 1 < models.length
        if (hasFallbackModel && (response.status === 400 || response.status === 404)) {
          continue
        }
        lastError = classifyHttpFailure(response.status)
        return { ok: false, error: lastError }
      }
      const rawBuf = await readBoundedResponseBuffer(
        response,
        MAX_JSON_RESPONSE_BYTES,
        combinedSignal
      )
      let parsed: unknown
      try {
        parsed = JSON.parse(rawBuf.toString('utf8'))
      } catch {
        return { ok: false, error: 'no-image' }
      }
      const first = isJsonRecord(parsed) && Array.isArray(parsed.data) ? parsed.data[0] : null
      if (!isJsonRecord(first)) {
        return { ok: false, error: 'no-image' }
      }
      if (typeof first.b64_json === 'string' && first.b64_json.trim()) {
        const decoded = decodeBase64Avatar(first.b64_json)
        return decoded ? { ok: true, image: decoded } : { ok: false, error: 'no-image' }
      }
      if (typeof first.url === 'string' && first.url.trim()) {
        const imgRes = await fetchUpstream({
          url: first.url.trim(),
          method: 'GET',
          headers: { accept: 'image/*' },
          signal: combinedSignal,
          allowPrivateNetwork: provider.allowPrivateNetwork === true
        })
        if (!imgRes.ok) {
          await imgRes.body?.cancel().catch(() => undefined)
          return { ok: false, error: 'no-image' }
        }
        const imgBuf = await readBoundedResponseBuffer(
          imgRes,
          MAX_BOT_AVATAR_SOURCE_BYTES,
          combinedSignal
        )
        const mimeType = detectImageMimeType(imgBuf)
        if (!mimeType || imgBuf.byteLength === 0) {
          return { ok: false, error: 'no-image' }
        }
        return { ok: true, image: { mimeType, base64: imgBuf.toString('base64') } }
      }
      return { ok: false, error: 'no-image' }
    }
    return { ok: false, error: lastError }
  } catch {
    if (input.signal.aborted) {
      return { ok: false, error: 'canceled' }
    }
    if (timedOut) {
      return { ok: false, error: 'timed-out' }
    }
    return { ok: false, error: 'failed' }
  } finally {
    clearTimeout(timer)
  }
}
