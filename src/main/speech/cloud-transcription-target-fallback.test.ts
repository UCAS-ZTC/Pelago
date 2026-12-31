// Permanent regression tests for Model Routing Center speech fallback URL normalization and invalid-URL skip (D097).
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import * as openAiSpeechStore from './openai-api-key-store'
import * as openAiCompatibleSpeechStore from './openai-compatible-speech-provider-store'
import {
  canReadCloudSpeechCredentials,
  hasCloudSpeechCredentials,
  resolveCloudTranscriptionTarget
} from './cloud-transcription-target'

function makeProvider(overrides: Partial<ModelFabricProvider>): ModelFabricProvider {
  return {
    id: 'prov-1',
    label: 'Provider',
    presetId: 'custom',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com',
    authHeaderMode: 'bearer',
    enabled: true,
    keys: [
      { keyId: 'k1', label: 'main', maskedTail: '…1111', enabled: true, order: 0, addedAt: 1 }
    ],
    models: [{ id: 'whisper-1', enabled: true }],
    failover: { cooldownMs: 60_000, maxAttempts: 1 },
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('cloud speech fallback URL normalization and cross-origin key protection (D097)', () => {
  it('appends /v1 before /audio/transcriptions when a Model Routing Center provider uses a bare origin URL', async () => {
    vi.spyOn(openAiCompatibleSpeechStore, 'readOpenAiCompatibleSpeechProvider').mockResolvedValue(null)
    vi.spyOn(openAiSpeechStore, 'readOpenAiSpeechApiKey').mockRejectedValue(new Error('not set'))
    const store = getHostModelFabricProviderStore()
    vi.spyOn(store, 'listProviders').mockResolvedValue({
      providers: [
        makeProvider({
          id: 'local-bare',
          label: 'Local Bare Gateway',
          baseUrl: 'http://127.0.0.1:8000',
          authHeaderMode: 'none',
          keys: [],
          models: [{ id: 'whisper-large-v3', enabled: true }]
        }),
        makeProvider({
          id: 'openai-bare',
          label: 'OpenAI Bare Origin',
          presetId: 'openai',
          baseUrl: 'https://api.openai.com'
        })
      ],
      routeGroups: [],
      recoveredFromBackup: false
    })
    vi.spyOn(store, 'resolveActiveKeySecrets').mockResolvedValue([
      { keyId: 'k1', label: 'main', secret: ['test', 'openai', 'bare'].join('-') }
    ])

    const compat = await resolveCloudTranscriptionTarget('openai-compatible')
    expect(compat.url).toBe('http://127.0.0.1:8000/v1/audio/transcriptions')

    const openai = await resolveCloudTranscriptionTarget('openai-gpt-transcribe')
    expect(openai.url).toBe('https://api.openai.com/v1/audio/transcriptions')
  })

  it('skips an OpenAI-preset provider with an invalid baseUrl instead of sending its key to api.openai.com', async () => {
    vi.spyOn(openAiSpeechStore, 'hasOpenAiSpeechApiKey').mockResolvedValue(false)
    vi.spyOn(openAiSpeechStore, 'canReadOpenAiSpeechApiKey').mockResolvedValue(false)
    vi.spyOn(openAiSpeechStore, 'readOpenAiSpeechApiKey').mockRejectedValue(new Error('not set'))
    const store = getHostModelFabricProviderStore()
    vi.spyOn(store, 'listProviders').mockResolvedValue({
      providers: [
        makeProvider({
          id: 'bad-relay',
          label: 'Broken Relay',
          presetId: 'openai',
          baseUrl: 'https://user:pass@relay.example/v1'
        })
      ],
      routeGroups: [],
      recoveredFromBackup: false
    })
    const secretSpy = vi.spyOn(store, 'resolveActiveKeySecrets').mockResolvedValue([
      { keyId: 'k1', label: 'main', secret: ['relay', 'secret', 'key'].join('-') }
    ])

    expect(await hasCloudSpeechCredentials('openai')).toBe(false)
    expect(await canReadCloudSpeechCredentials('openai')).toBe(false)
    await expect(resolveCloudTranscriptionTarget('openai-gpt-transcribe')).rejects.toThrow()
    expect(secretSpy).not.toHaveBeenCalled()
  })
})
