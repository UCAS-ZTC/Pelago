// Verifies Model Fabric OpenAI-compatible avatar generation (`POST /v1/images/generations`) & capability probe [一.11].
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { closeHostModelLedgerStore } from '../bots/pelago-model-routing/pelago-model-ledger-store'
import type { ModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import type { UpstreamFetchInput } from '../model-fabric/model-fabric-pinned-fetch'
import {
  buildImagesGenerationsUrl,
  findModelFabricImageProvider,
  generateAvatarViaModelFabric,
  IMAGE_MODEL_PATTERN,
  isModelFabricAvatarGenerationReady
} from './model-fabric-avatar-generation'

// Minimal valid 8-byte PNG signature + IHDR stub for magic-byte validation
const SAMPLE_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d
]).toString('base64')

function makeOpenAiProvider(overrides: Partial<ModelFabricProvider> = {}): ModelFabricProvider {
  return {
    id: 'openai-img',
    label: 'OpenAI',
    presetId: 'openai',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    authHeaderMode: 'bearer',
    enabled: true,
    keys: [
      {
        keyId: 'k1',
        label: 'primary',
        maskedTail: '…2222',
        enabled: true,
        order: 0,
        addedAt: 1
      }
    ],
    models: [{ id: 'gpt-4o', enabled: true }],
    failover: { cooldownMs: 60_000, maxAttempts: 1 },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

function makeFakeStore(providers: ModelFabricProvider[]): ModelFabricProviderStore {
  return {
    listProviders: vi.fn(async () => ({ providers, routeGroups: [] })),
    resolveActiveKeySecrets: vi.fn(async () => [{ keyId: 'k1', secret: 'test-avatar-key-1' }]),
    recordLearnedAuthHeader: vi.fn(async () => undefined)
  } as unknown as ModelFabricProviderStore
}

afterEach(() => {
  closeHostModelLedgerStore()
  vi.restoreAllMocks()
})

describe('Model Fabric OpenAI-compatible avatar generation [一.11]', () => {
  it('detects enabled OpenAI / OpenAI-compatible providers as avatar-ready', async () => {
    const store = makeFakeStore([makeOpenAiProvider()])
    expect(await findModelFabricImageProvider(store)).not.toBeNull()
    expect(await isModelFabricAvatarGenerationReady(store)).toBe(true)

    const anthropicOnly = makeFakeStore([
      makeOpenAiProvider({
        id: 'claude-only',
        presetId: 'anthropic',
        protocol: 'anthropic-messages',
        baseUrl: 'https://api.anthropic.com'
      })
    ])
    expect(await isModelFabricAvatarGenerationReady(anthropicOnly)).toBe(false)
  })

  it('rejects text-only OpenAI-compatible providers (Ollama/DeepSeek/Groq) unless an image model is configured', async () => {
    const textOnlyStore = makeFakeStore([
      makeOpenAiProvider({
        id: 'ollama-local',
        label: 'Ollama',
        presetId: 'ollama',
        baseUrl: 'http://localhost:11434/v1',
        authHeaderMode: 'none',
        keys: [],
        models: [{ id: 'llama3.2', enabled: true }]
      }),
      makeOpenAiProvider({
        id: 'deepseek-text',
        label: 'DeepSeek',
        presetId: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        models: [{ id: 'deepseek-chat', enabled: true }]
      }),
      makeOpenAiProvider({
        id: 'groq-text',
        label: 'Groq',
        presetId: 'custom',
        baseUrl: 'https://api.groq.com/openai/v1',
        models: [{ id: 'llama-3.3-70b-versatile', enabled: true }]
      })
    ])
    expect(await findModelFabricImageProvider(textOnlyStore)).toBeNull()
    expect(await isModelFabricAvatarGenerationReady(textOnlyStore)).toBe(false)

    const out = await generateAvatarViaModelFabric({
      prompt: 'Robot avatar',
      signal: new AbortController().signal,
      store: textOnlyStore
    })
    expect(out).toEqual({ ok: false, error: 'unavailable' })

    const explicitImageProxy = makeOpenAiProvider({
      id: 'custom-image-proxy',
      label: 'Custom Image Proxy',
      presetId: 'custom',
      baseUrl: 'https://proxy.example.com/v1',
      models: [{ id: 'flux-1.1-pro', enabled: true }]
    })
    const explicitStore = makeFakeStore([
      makeOpenAiProvider({
        id: 'deepseek-first',
        presetId: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        models: [{ id: 'deepseek-reasoner', enabled: true }]
      }),
      explicitImageProxy
    ])
    expect((await findModelFabricImageProvider(explicitStore))?.id).toBe('custom-image-proxy')
    expect(await isModelFabricAvatarGenerationReady(explicitStore)).toBe(true)
  })

  it('omits response_format for gpt-image-1, falls back to dall-e-3 on 404, and decodes PNG payload', async () => {
    const store = makeFakeStore([makeOpenAiProvider()])
    const seenPayloads: Record<string, unknown>[] = []
    const fetchUpstream = vi.fn(async (input: UpstreamFetchInput) => {
      expect(input.url).toBe('https://api.openai.com/v1/images/generations')
      const body = JSON.parse(Buffer.from(input.body ?? new Uint8Array()).toString('utf8')) as Record<
        string,
        unknown
      >
      seenPayloads.push(body)
      if (body.model === 'gpt-image-1') {
        return new Response(JSON.stringify({ error: { message: 'model not found' } }), {
          status: 404,
          headers: { 'content-type': 'application/json' }
        })
      }
      return new Response(JSON.stringify({ data: [{ b64_json: SAMPLE_PNG_BASE64 }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    })

    const out = await generateAvatarViaModelFabric({
      prompt: 'Minimalist geometric robot portrait',
      signal: new AbortController().signal,
      store,
      fetchUpstream
    })

    expect(out.ok).toBe(true)
    if (out.ok) {
      expect(out.image.mimeType).toBe('image/png')
      expect(out.image.base64).toBe(SAMPLE_PNG_BASE64)
    }
    expect(seenPayloads).toHaveLength(2)
    expect(seenPayloads[0]).toMatchObject({ model: 'gpt-image-1', n: 1, size: '1024x1024' })
    expect(seenPayloads[0]).not.toHaveProperty('response_format')
    expect(seenPayloads[1]).toMatchObject({
      model: 'dall-e-3',
      response_format: 'b64_json'
    })
  })

  it('maps HTTP 401/429 upstream errors cleanly to signed-out / usage-limit', async () => {
    const store = makeFakeStore([
      makeOpenAiProvider({
        models: [{ id: 'dall-e-3', enabled: true }]
      })
    ])

    const unauthorized = await generateAvatarViaModelFabric({
      prompt: 'Avatar',
      signal: new AbortController().signal,
      store,
      fetchUpstream: async () => new Response('unauthorized', { status: 401 })
    })
    expect(unauthorized).toEqual({ ok: false, error: 'signed-out' })

    const rateLimited = await generateAvatarViaModelFabric({
      prompt: 'Avatar',
      signal: new AbortController().signal,
      store,
      fetchUpstream: async () => new Response('too many requests', { status: 429 })
    })
    expect(rateLimited).toEqual({ ok: false, error: 'usage-limit' })
  })

  it('[P1-18] enforces budget hard cap, records FinOps usage, normalizes /v1 gateway URLs, and matches namespaced image models', async () => {
    const namespacedModels = [
      'black-forest-labs/FLUX.1-schnell',
      'Kwai-Kolors/Kolors',
      'stabilityai/stable-diffusion-3.5-large',
      'Qwen/Qwen-Image',
      'wanx2.1-t2i-turbo'
    ]
    for (const model of namespacedModels) {
      expect(IMAGE_MODEL_PATTERN.test(model), `must match image model: ${model}`).toBe(true)
    }

    const customGateway = makeOpenAiProvider({
      id: 'siliconflow',
      presetId: 'custom',
      baseUrl: 'https://gw.example.com',
      models: [{ id: 'black-forest-labs/FLUX.1-schnell', enabled: true }]
    })
    expect(buildImagesGenerationsUrl(customGateway)).toBe(
      'https://gw.example.com/v1/images/generations'
    )
    expect(
      buildImagesGenerationsUrl(makeOpenAiProvider({ baseUrl: 'https://gw.example.com/proxy' }))
    ).toBe('https://gw.example.com/proxy/v1/images/generations')
    expect(
      buildImagesGenerationsUrl(makeOpenAiProvider({ baseUrl: 'https://gw.example.com/v2' }))
    ).toBe('https://gw.example.com/v2/images/generations')

    const store = makeFakeStore([customGateway])
    expect((await findModelFabricImageProvider(store))?.id).toBe('siliconflow')

    // Hard budget lock blocks upstream before fetchUpstream is ever invoked
    const blockedFetch = vi.fn()
    const locked = await generateAvatarViaModelFabric({
      prompt: 'Robot portrait',
      signal: new AbortController().signal,
      store,
      fetchUpstream: blockedFetch,
      checkBudgetLock: async () => 'Company daily cap reached'
    })
    expect(locked).toEqual({ ok: false, error: 'usage-limit' })
    expect(blockedFetch).not.toHaveBeenCalled()

    // Successful call invokes /v1/images/generations and records FinOps usage
    const recorded: unknown[] = []
    const ok = await generateAvatarViaModelFabric({
      prompt: 'Cyberpunk owl badge',
      signal: new AbortController().signal,
      store,
      checkBudgetLock: async () => null,
      recordUsage: async (input) => {
        recorded.push(input)
        return true
      },
      fetchUpstream: async (req) => {
        expect(req.url).toBe('https://gw.example.com/v1/images/generations')
        return new Response(
          JSON.stringify({
            data: [{ b64_json: SAMPLE_PNG_BASE64 }],
            usage: { input_tokens: 120, output_tokens: 64 }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
    })
    expect(ok.ok).toBe(true)
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({
      agent: 'pelago-direct',
      providerId: 'siliconflow',
      model: 'siliconflow/black-forest-labs/FLUX.1-schnell',
      inputTokens: 120,
      outputTokens: 64,
      routingSource: 'avatar-generation'
    })
  })
})
