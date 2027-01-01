import type { SpeechModelProvider } from '../../shared/speech/speech-types'
import { openAiCompatibleTranscriptionUrl } from '../../shared/speech/openai-compatible-endpoint'
import type { ModelFabricProvider } from '../../shared/model-fabric/model-fabric-schemas'
import { isForbiddenHostLabel } from '../../shared/model-fabric/model-fabric-url-normalization'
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
const GROQ_DEFAULT_TRANSCRIPTION_MODEL = 'whisper-large-v3-turbo'
const OPENAI_COMPAT_DEFAULT_TRANSCRIPTION_MODEL = 'whisper-1'
const TRANSCRIPTION_MODEL_ID_RE =
  /(?:^|[-_/])(whisper|transcribe|sensevoice|paraformer|fun-asr|asr|stt)(?:[-_/0-9.]|$)/i
const TRAILING_VERSION_SEGMENT_RE = /\/v\d+(?:beta\d*|alpha\d*)?(?:\/openai)?$/i
const TRANSCRIPTION_SUFFIX = '/audio/transcriptions'

/** Resolves a Model Routing Center provider base URL to its transcription endpoint, adding `/v1` for bare origins. */
function modelFabricTranscriptionUrl(baseUrl: string): string {
  const parsed = new URL(openAiCompatibleTranscriptionUrl(baseUrl))
  if (isForbiddenHostLabel(parsed.hostname)) {
    throw new Error('Base URL hostname is not permitted.')
  }
  const rawTrimmed = baseUrl.trim().replace(/\/+$/, '')
  const prefix = parsed.pathname.slice(0, -TRANSCRIPTION_SUFFIX.length)
  if (!rawTrimmed.endsWith(TRANSCRIPTION_SUFFIX) && !TRAILING_VERSION_SEGMENT_RE.test(prefix)) {
    parsed.pathname = `${prefix}/v1${TRANSCRIPTION_SUFFIX}`
  }
  return parsed.toString()
}

function hasValidModelFabricTranscriptionUrl(baseUrl: string): boolean {
  try {
    modelFabricTranscriptionUrl(baseUrl)
    return true
  } catch {
    return false
  }
}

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

function providerHostname(baseUrl: string): string | null {
  try {
    return new URL(baseUrl).hostname.toLowerCase()
  } catch {
    return null
  }
}

function isOpenAiProtocolProvider(provider: ModelFabricProvider): boolean {
  return provider.protocol === 'openai-chat' || provider.protocol === 'openai-responses'
}

function hasUsableProviderAuth(provider: ModelFabricProvider): boolean {
  if (!provider.enabled) {
    return false
  }
  if (provider.authHeaderMode === 'none') {
    return true
  }
  return provider.keys.some((key) => key.enabled)
}

function isOfficialOpenAiProvider(provider: ModelFabricProvider): boolean {
  if (!provider.enabled || provider.authHeaderMode === 'none') {
    return false
  }
  if (!provider.keys.some((key) => key.enabled) || !hasValidModelFabricTranscriptionUrl(provider.baseUrl)) {
    return false
  }
  if (provider.presetId === 'openai') {
    return true
  }
  return providerHostname(provider.baseUrl) === 'api.openai.com'
}

function isGroqProvider(provider: ModelFabricProvider): boolean {
  return providerHostname(provider.baseUrl) === 'api.groq.com'
}

function findConfiguredTranscriptionModelId(provider: ModelFabricProvider): string | null {
  for (const model of provider.models) {
    if (model.enabled === false) {
      continue
    }
    const id = model.id.trim()
    if (id && TRANSCRIPTION_MODEL_ID_RE.test(id)) {
      return id
    }
  }
  return null
}

type CompatibleModelFabricCandidate = {
  provider: ModelFabricProvider
  model: string
  priority: number
}

function toCompatibleTranscriptionCandidate(
  provider: ModelFabricProvider
): CompatibleModelFabricCandidate | null {
  if (
    !isOpenAiProtocolProvider(provider) ||
    !hasUsableProviderAuth(provider) ||
    !hasValidModelFabricTranscriptionUrl(provider.baseUrl)
  ) {
    return null
  }
  const explicitModel = findConfiguredTranscriptionModelId(provider)
  if (explicitModel) {
    return { provider, model: explicitModel, priority: 0 }
  }
  if (isGroqProvider(provider) && provider.authHeaderMode !== 'none') {
    return { provider, model: GROQ_DEFAULT_TRANSCRIPTION_MODEL, priority: 1 }
  }
  if (isOfficialOpenAiProvider(provider)) {
    return { provider, model: OPENAI_COMPAT_DEFAULT_TRANSCRIPTION_MODEL, priority: 2 }
  }
  return null
}

async function listModelFabricProvidersSafe(): Promise<ModelFabricProvider[]> {
  try {
    const snapshot = await getHostModelFabricProviderStore().listProviders()
    return snapshot.providers
  } catch {
    return []
  }
}

async function listOpenAiModelFabricFallbackProviders(): Promise<ModelFabricProvider[]> {
  return (await listModelFabricProvidersSafe()).filter(isOfficialOpenAiProvider)
}

async function listCompatibleModelFabricFallbackCandidates(): Promise<
  CompatibleModelFabricCandidate[]
> {
  const providers = await listModelFabricProvidersSafe()
  return providers
    .map(toCompatibleTranscriptionCandidate)
    .filter((entry): entry is CompatibleModelFabricCandidate => entry !== null)
    .toSorted((left, right) => left.priority - right.priority)
}

async function resolveProviderSecret(provider: ModelFabricProvider): Promise<string | null> {
  if (provider.authHeaderMode === 'none') {
    return ''
  }
  try {
    const secrets = await getHostModelFabricProviderStore().resolveActiveKeySecrets(provider.id)
    const active = secrets.find((entry) => entry.secret.trim().length > 0)
    return active ? active.secret.trim() : null
  } catch {
    return null
  }
}

async function resolveOpenAiModelFabricFallback(): Promise<{
  apiKey: string
  url: string
  label: string
} | null> {
  const providers = await listOpenAiModelFabricFallbackProviders()
  for (const provider of providers) {
    let url: string
    try {
      url = modelFabricTranscriptionUrl(provider.baseUrl)
    } catch {
      // Never redirect a provider's key to api.openai.com when its configured baseUrl is invalid.
      continue
    }
    const apiKey = await resolveProviderSecret(provider)
    if (!apiKey) {
      continue
    }
    return {
      apiKey,
      url,
      label: provider.label.trim() || 'OpenAI'
    }
  }
  return null
}

async function resolveOpenAiCompatibleModelFabricFallback(): Promise<CloudTranscriptionTarget | null> {
  const candidates = await listCompatibleModelFabricFallbackCandidates()
  for (const candidate of candidates) {
    let url: string
    try {
      url = modelFabricTranscriptionUrl(candidate.provider.baseUrl)
    } catch {
      // Skip invalid base URLs before reading secrets.
      continue
    }
    const apiKey = await resolveProviderSecret(candidate.provider)
    if (apiKey === null) {
      continue
    }
    return {
      url,
      model: candidate.model,
      apiKey,
      label: candidate.provider.label.trim() || new URL(url).host
    }
  }
  return null
}

export async function hasCloudSpeechCredentials(provider: SpeechModelProvider): Promise<boolean> {
  if (provider === 'openai-compatible') {
    if (await hasOpenAiCompatibleSpeechProvider()) {
      return true
    }
    return (await listCompatibleModelFabricFallbackCandidates()).length > 0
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
    if (await canReadOpenAiCompatibleSpeechProvider()) {
      return true
    }
    return (await resolveOpenAiCompatibleModelFabricFallback()) !== null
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
    if (provider) {
      const url = openAiCompatibleTranscriptionUrl(provider.baseUrl)
      return { url, model: provider.model, apiKey: provider.apiKey, label: new URL(url).host }
    }
    const fallback = await resolveOpenAiCompatibleModelFabricFallback()
    if (fallback) {
      return fallback
    }
    throw new Error('The OpenAI-compatible speech provider is not set up')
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
