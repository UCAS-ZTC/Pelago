import type { SpeechModelProvider } from '../../shared/speech/speech-types'
import { openAiCompatibleTranscriptionUrl } from '../../shared/speech/openai-compatible-endpoint'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { getHostModelFabricProviderStore } from '../model-fabric/model-fabric-provider-store'
import { getCatalogModel, replaceRetiredSpeechModelId } from './model-catalog'
import {
  canReadOpenAiSpeechApiKey,
  hasOpenAiSpeechApiKey,
  readOpenAiSpeechApiKey
} from './openai-api-key-store'
import {
  canReadOpenAiCompatibleSpeechProvider,
  hasOpenAiCompatibleSpeechProvider,
  readOpenAiCompatibleSpeechProvider
} from './openai-compatible-speech-provider-store'

export const OPENAI_TRANSCRIPTION_URL = 'https://api.openai.com/v1/audio/transcriptions'

const OPENAI_TRANSCRIPTION_MODEL_BY_ID: Record<string, string> = {
  'openai-gpt-transcribe': 'gpt-transcribe'
}

export type CloudTranscriptionTarget = {
  url: string
  model: string
  /** Empty when the server takes no key. */
  apiKey: string
  /** Names the service in errors. */
  label: string
}

function isOfficialOpenAiProvider(provider: ModelFabricProvider): boolean {
  if (!provider.enabled || provider.authHeaderMode === 'none') {
    return false
  }
  if (!provider.keys.some((key) => key.enabled)) {
    return false
  }
  if (provider.presetId === 'openai') {
    return true
  }
  try {
    return new URL(provider.baseUrl).hostname.toLowerCase() === 'api.openai.com'
  } catch {
    return false
  }
}

async function listOpenAiModelFabricFallbackProviders(): Promise<ModelFabricProvider[]> {
  try {
    const snapshot = await getHostModelFabricProviderStore().listProviders()
    return snapshot.providers.filter(isOfficialOpenAiProvider)
  } catch {
    return []
  }
}

async function resolveOpenAiModelFabricFallback(): Promise<{
  apiKey: string
  url: string
  label: string
} | null> {
  const providers = await listOpenAiModelFabricFallbackProviders()
  if (providers.length === 0) {
    return null
  }
  const store = getHostModelFabricProviderStore()
  for (const provider of providers) {
    try {
      const secrets = await store.resolveActiveKeySecrets(provider.id)
      const active = secrets.find((entry) => entry.secret.trim().length > 0)
      if (!active) {
        continue
      }
      let url = OPENAI_TRANSCRIPTION_URL
      try {
        url = openAiCompatibleTranscriptionUrl(provider.baseUrl)
      } catch {
        url = OPENAI_TRANSCRIPTION_URL
      }
      return {
        apiKey: active.secret.trim(),
        url,
        label: provider.label.trim() || 'OpenAI'
      }
    } catch {
      // Try next matching provider if key decryption failed for this one.
    }
  }
  return null
}

export async function hasCloudSpeechCredentials(provider: SpeechModelProvider): Promise<boolean> {
  if (provider === 'openai-compatible') {
    return await hasOpenAiCompatibleSpeechProvider()
  }
  if (await hasOpenAiSpeechApiKey()) {
    return true
  }
  return (await listOpenAiModelFabricFallbackProviders()).length > 0
}

/** Headless hosts can't raise keychain prompts, so their readiness verifies decryption. */
export async function canReadCloudSpeechCredentials(
  provider: SpeechModelProvider
): Promise<boolean> {
  if (provider === 'openai-compatible') {
    return await canReadOpenAiCompatibleSpeechProvider()
  }
  if (await canReadOpenAiSpeechApiKey()) {
    return true
  }
  return (await resolveOpenAiModelFabricFallback()) !== null
}

/** Reads the key (and the compatible provider's URL) only when audio is ready to upload. */
export async function resolveCloudTranscriptionTarget(
  modelId: string
): Promise<CloudTranscriptionTarget> {
  if (getCatalogModel(modelId)?.provider === 'openai-compatible') {
    const provider = await readOpenAiCompatibleSpeechProvider()
    if (!provider) {
      throw new Error('The OpenAI-compatible speech provider is not set up')
    }
    const url = openAiCompatibleTranscriptionUrl(provider.baseUrl)
    return { url, model: provider.model, apiKey: provider.apiKey, label: new URL(url).host }
  }
  // Settings load already moves retired ids; this catches a caller still holding one.
  const model = OPENAI_TRANSCRIPTION_MODEL_BY_ID[replaceRetiredSpeechModelId(modelId)]
  if (!model) {
    throw new Error(`Unknown OpenAI transcription model: ${modelId}`)
  }
  try {
    const apiKey = await readOpenAiSpeechApiKey()
    if (apiKey.trim()) {
      return {
        url: OPENAI_TRANSCRIPTION_URL,
        model,
        apiKey,
        label: 'OpenAI'
      }
    }
  } catch (dedicatedError) {
    const fallback = await resolveOpenAiModelFabricFallback()
    if (fallback) {
      return {
        url: fallback.url,
        model,
        apiKey: fallback.apiKey,
        label: fallback.label
      }
    }
    throw dedicatedError
  }
  const fallback = await resolveOpenAiModelFabricFallback()
  if (fallback) {
    return {
      url: fallback.url,
      model,
      apiKey: fallback.apiKey,
      label: fallback.label
    }
  }
  throw new Error('OpenAI API key is not configured')
}
