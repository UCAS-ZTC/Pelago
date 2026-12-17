// Verifies Cloud Speech Transcription falls back to a configured OpenAI Model Fabric provider key [三.4].
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import * as openAiSpeechStore from './openai-api-key-store'
import * as openAiCompatibleSpeechStore from './openai-compatible-speech-provider-store'
import {
  canReadCloudSpeechCredentials,
  hasCloudSpeechCredentials,
  OPENAI_TRANSCRIPTION_URL,
  resolveCloudTranscriptionTarget
} from './cloud-transcription-target'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('cloud-transcription-target Model Fabric OpenAI key fallback [三.4]', () => {
  it('reuses configured OpenAI Model Fabric key when no dedicated speech OpenAI key is stored', async () => {
    vi.spyOn(openAiSpeechStore, 'hasOpenAiSpeechApiKey').mockResolvedValue(false)
    vi.spyOn(openAiSpeechStore, 'canReadOpenAiSpeechApiKey').mockResolvedValue(false)
    vi.spyOn(openAiSpeechStore, 'readOpenAiSpeechApiKey').mockRejectedValue(
      new Error('OpenAI API key is not configured')
    )

    const store = getHostModelFabricProviderStore()
    vi.spyOn(store, 'listProviders').mockResolvedValue({
      providers: [
        {
          id: 'openai-fabric',
          label: 'OpenAI Primary',
          presetId: 'openai',
          protocol: 'openai-chat',
          baseUrl: 'https://api.openai.com/v1',
          authHeaderMode: 'bearer',
          enabled: true,
          keys: [
            {
              keyId: 'k1',
              label: 'main',
              maskedTail: '…3333',
              enabled: true,
              order: 0,
              addedAt: 1
            }
          ],
          models: [{ id: 'gpt-4o', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 1 },
          createdAt: 1,
          updatedAt: 1
        }
      ],
      routeGroups: [],
      recoveredFromBackup: false
    })
    vi.spyOn(store, 'resolveActiveKeySecrets').mockResolvedValue([
      { keyId: 'k1', label: 'main', secret: 'test-speech-fallback-key' }
    ])

    expect(await hasCloudSpeechCredentials('openai')).toBe(true)
    expect(await canReadCloudSpeechCredentials('openai')).toBe(true)
    const target = await resolveCloudTranscriptionTarget('openai-gpt-transcribe')
    expect(target).toEqual({
      url: OPENAI_TRANSCRIPTION_URL,
      model: 'gpt-transcribe',
      apiKey: 'test-speech-fallback-key',
      label: 'OpenAI Primary'
    })
  })

  it('prefers the dedicated OpenAI speech key when present', async () => {
    vi.spyOn(openAiSpeechStore, 'readOpenAiSpeechApiKey').mockResolvedValue('test-dedicated-speech-key')
    const store = getHostModelFabricProviderStore()
    const listSpy = vi.spyOn(store, 'listProviders')

    const target = await resolveCloudTranscriptionTarget('openai-gpt-transcribe')
    expect(target.apiKey).toBe('test-dedicated-speech-key')
    expect(target.url).toBe(OPENAI_TRANSCRIPTION_URL)
    expect(listSpy).not.toHaveBeenCalled()
  })

  it('reuses Groq and Whisper-capable OpenAI-compatible Model Fabric providers for openai-compatible STT (P1-39c)', async () => {
    vi.spyOn(openAiCompatibleSpeechStore, 'hasOpenAiCompatibleSpeechProvider').mockResolvedValue(
      false
    )
    vi.spyOn(
      openAiCompatibleSpeechStore,
      'canReadOpenAiCompatibleSpeechProvider'
    ).mockResolvedValue(false)
    vi.spyOn(openAiCompatibleSpeechStore, 'readOpenAiCompatibleSpeechProvider').mockResolvedValue(
      null
    )

    const store = getHostModelFabricProviderStore()
    vi.spyOn(store, 'listProviders').mockResolvedValue({
      providers: [
        {
          id: 'deepseek-chat-only',
          label: 'DeepSeek',
          presetId: 'deepseek',
          protocol: 'openai-chat',
          baseUrl: 'https://api.deepseek.com/v1',
          authHeaderMode: 'bearer',
          enabled: true,
          keys: [
            { keyId: 'dk1', label: 'main', maskedTail: '…1111', enabled: true, order: 0, addedAt: 1 }
          ],
          models: [{ id: 'deepseek-chat', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 1 },
          createdAt: 1,
          updatedAt: 1
        },
        {
          id: 'groq-audio',
          label: 'Groq Audio',
          presetId: 'custom',
          protocol: 'openai-chat',
          baseUrl: 'https://api.groq.com/openai/v1',
          authHeaderMode: 'bearer',
          enabled: true,
          keys: [
            { keyId: 'gk1', label: 'main', maskedTail: '…2222', enabled: true, order: 0, addedAt: 1 }
          ],
          models: [{ id: 'llama-3.3-70b-versatile', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 1 },
          createdAt: 1,
          updatedAt: 1
        }
      ],
      routeGroups: [],
      recoveredFromBackup: false
    })
    vi.spyOn(store, 'resolveActiveKeySecrets').mockResolvedValue([
      { keyId: 'gk1', label: 'main', secret: 'test-groq-stt-fallback' }
    ])

    expect(await hasCloudSpeechCredentials('openai-compatible')).toBe(true)
    expect(await canReadCloudSpeechCredentials('openai-compatible')).toBe(true)
    const target = await resolveCloudTranscriptionTarget('openai-compatible')
    expect(target).toEqual({
      url: 'https://api.groq.com/openai/v1/audio/transcriptions',
      model: 'whisper-large-v3-turbo',
      apiKey: 'test-groq-stt-fallback',
      label: 'Groq Audio'
    })
  })

  it('prefers an explicit whisper/transcribe model on an OpenAI-compatible gateway over generic fallbacks', async () => {
    vi.spyOn(openAiCompatibleSpeechStore, 'readOpenAiCompatibleSpeechProvider').mockResolvedValue(
      null
    )
    const store = getHostModelFabricProviderStore()
    vi.spyOn(store, 'listProviders').mockResolvedValue({
      providers: [
        {
          id: 'local-whisper-gw',
          label: 'Local Whisper Gateway',
          presetId: 'custom',
          protocol: 'openai-chat',
          baseUrl: 'http://127.0.0.1:8000/v1',
          authHeaderMode: 'none',
          enabled: true,
          keys: [],
          models: [{ id: 'Systran/faster-whisper-small', enabled: true }],
          failover: { cooldownMs: 60_000, maxAttempts: 1 },
          createdAt: 1,
          updatedAt: 1
        }
      ],
      routeGroups: [],
      recoveredFromBackup: false
    })

    const target = await resolveCloudTranscriptionTarget('openai-compatible')
    expect(target).toEqual({
      url: 'http://127.0.0.1:8000/v1/audio/transcriptions',
      model: 'Systran/faster-whisper-small',
      apiKey: '',
      label: 'Local Whisper Gateway'
    })
  })
})
