// Vault-secured config & API key store for Pelago's lightweight multi-provider Cloud TTS service.
import { join, resolve } from 'node:path'
import {
  CloudTtsConfigSchema,
  defaultCloudTtsConfig,
  type CloudTtsConfig,
  type CloudTtsProviderId,
  type CloudTtsPublicStatus
} from '../../../shared/speech/tts-types'
import { maskImSecretTail, normalizeImBridgeBaseUrl } from '../../../shared/im-bridge/im-bridge-schemas'
import { readLastGoodJson, writeLastGoodJson } from '../../model-fabric/lastgood-json-file'
import {
  createModelFabricKeyVault,
  defaultModelFabricDataDir,
  type ModelFabricKeyVault
} from '../../model-fabric/model-fabric-key-vault'

const TTS_CONFIG_FILENAME = 'pelago-cloud-tts.json'
const TTS_VAULT_FILENAME = 'pelago-cloud-tts-keys.enc'
const TTS_VAULT_SLOT = 'api-key'

export const DEFAULT_TTS_BASE_URLS: Record<CloudTtsProviderId, string> = {
  'openai-compatible': 'https://api.openai.com',
  doubao: 'https://openspeech.bytedance.com',
  dashscope: 'https://dashscope.aliyuncs.com'
}

function validateTtsConfig(parsed: unknown): CloudTtsConfig | null {
  const res = CloudTtsConfigSchema.safeParse(parsed)
  return res.success ? res.data : null
}

function originOfUrl(raw: string): string {
  return new URL(raw).origin.toLowerCase()
}

export type CloudTtsUpdateInput = Partial<{
  enabled: boolean
  provider: CloudTtsProviderId
  baseUrl: string | null
  model: string
  voice: string
  speed: number
  format: CloudTtsConfig['format']
  appId: string | null
  cluster: string | null
  apiKey: string | null
  resetKeyOnOriginChange: boolean
  imVoiceReplyEnabled: boolean
  allowPrivateNetwork: boolean
}>

export type CloudTtsStore = {
  readConfig: () => Promise<CloudTtsConfig>
  getApiKey: (provider: CloudTtsProviderId) => Promise<string | null>
  listAllSecrets: () => Promise<string[]>
  getPublicStatus: () => Promise<CloudTtsPublicStatus>
  updateConfig: (patch: CloudTtsUpdateInput) => Promise<CloudTtsPublicStatus>
}

export function createCloudTtsStore(options?: {
  dataDir?: string
  configPath?: string
  vault?: ModelFabricKeyVault
}): CloudTtsStore {
  const dataDir = options?.dataDir ?? defaultModelFabricDataDir()
  const configPath = resolve(options?.configPath ?? join(dataDir, TTS_CONFIG_FILENAME))
  const vault = options?.vault ?? createModelFabricKeyVault(join(dataDir, TTS_VAULT_FILENAME))

  async function readConfig(): Promise<CloudTtsConfig> {
    const read = await readLastGoodJson(configPath, validateTtsConfig)
    return read.status === 'missing' ? defaultCloudTtsConfig() : read.value
  }

  async function getPublicStatus(): Promise<CloudTtsPublicStatus> {
    const cfg = await readConfig()
    const [keyForCurrent, protection] = await Promise.all([
      vault.getKey(cfg.provider, TTS_VAULT_SLOT).catch(() => null),
      vault.protection().catch(() => null)
    ])
    const hasApiKey = Boolean(keyForCurrent)
    const configured = hasApiKey && (cfg.provider !== 'doubao' || Boolean(cfg.appId?.trim()))
    const tail = maskImSecretTail(keyForCurrent)
    return {
      ...cfg,
      hasApiKey,
      ...(tail ? { apiKeyTail: tail } : {}),
      vaultProtected: protection !== 'plaintext',
      configured
    }
  }

  async function updateConfig(patch: CloudTtsUpdateInput): Promise<CloudTtsPublicStatus> {
    const prev = await readConfig()
    const nextProvider = patch.provider ?? prev.provider
    const prevEffectiveUrl = prev.baseUrl ?? DEFAULT_TTS_BASE_URLS[prev.provider]
    let nextBaseUrl = prev.baseUrl
    if (patch.baseUrl !== undefined) {
      nextBaseUrl =
        patch.baseUrl && patch.baseUrl.trim()
          ? normalizeImBridgeBaseUrl(patch.baseUrl.trim())
          : undefined
    } else if (patch.provider && patch.provider !== prev.provider) {
      nextBaseUrl = undefined
    }
    const nextEffectiveUrl = nextBaseUrl ?? DEFAULT_TTS_BASE_URLS[nextProvider]
    const nextAllowPrivateNetwork =
      patch.allowPrivateNetwork !== undefined ? patch.allowPrivateNetwork : prev.allowPrivateNetwork
    const existingKey = await vault.getKey(nextProvider, TTS_VAULT_SLOT).catch(() => null)
    const referenceOriginForNextProvider =
      nextProvider === prev.provider
        ? originOfUrl(prevEffectiveUrl)
        : originOfUrl(DEFAULT_TTS_BASE_URLS[nextProvider])
    const originChanged = referenceOriginForNextProvider !== originOfUrl(nextEffectiveUrl)
    const privateNetworkChanged = nextAllowPrivateNetwork !== prev.allowPrivateNetwork
    const requiresOriginReset = originChanged || privateNetworkChanged

    if (
      requiresOriginReset &&
      existingKey &&
      patch.apiKey === undefined &&
      patch.resetKeyOnOriginChange !== true
    ) {
      throw new Error(
        'Changing TTS baseUrl origin or allowPrivateNetwork while an API key is saved requires resetKeyOnOriginChange: true or providing a new apiKey.'
      )
    }

    const next: CloudTtsConfig = CloudTtsConfigSchema.parse({
      ...prev,
      ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
      provider: nextProvider,
      ...(nextBaseUrl ? { baseUrl: nextBaseUrl } : {}),
      ...(patch.model !== undefined ? { model: patch.model.trim() } : {}),
      ...(patch.voice !== undefined ? { voice: patch.voice.trim() } : {}),
      ...(patch.speed !== undefined ? { speed: patch.speed } : {}),
      ...(patch.format !== undefined ? { format: patch.format } : {}),
      ...(patch.imVoiceReplyEnabled !== undefined
        ? { imVoiceReplyEnabled: patch.imVoiceReplyEnabled }
        : {}),
      ...(patch.allowPrivateNetwork !== undefined
        ? { allowPrivateNetwork: patch.allowPrivateNetwork }
        : {})
    })
    if (!nextBaseUrl) {
      delete next.baseUrl
    }
    if (patch.appId !== undefined) {
      const clean = patch.appId?.trim()
      if (clean) {
        next.appId = clean
      } else {
        delete next.appId
      }
    }
    if (patch.cluster !== undefined) {
      const clean = patch.cluster?.trim()
      if (clean) {
        next.cluster = clean
      } else {
        delete next.cluster
      }
    }

    if (requiresOriginReset && patch.resetKeyOnOriginChange === true && patch.apiKey === undefined) {
      await vault.deleteKey(nextProvider, TTS_VAULT_SLOT)
    }
    if (patch.apiKey === null) {
      await vault.deleteKey(nextProvider, TTS_VAULT_SLOT)
    } else if (typeof patch.apiKey === 'string') {
      const trimmed = patch.apiKey.trim()
      if (!trimmed) {
        throw new Error('TTS API key cannot be empty.')
      }
      await vault.setKey(nextProvider, TTS_VAULT_SLOT, trimmed)
    }

    await writeLastGoodJson(configPath, next, validateTtsConfig)
    return getPublicStatus()
  }

  return {
    readConfig,
    getApiKey: (provider) => vault.getKey(provider, TTS_VAULT_SLOT),
    listAllSecrets: () => (vault.listAllSecrets ? vault.listAllSecrets() : Promise.resolve([])),
    getPublicStatus,
    updateConfig
  }
}
