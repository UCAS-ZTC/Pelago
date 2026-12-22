// Encrypted Web Search API key vault and non-secret provider config stored outside `bots/`.
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { chmod, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  maskWebSearchKeyTail,
  normalizeSearxngBaseUrl,
  PELAGO_WEB_SEARCH_API_PROVIDERS,
  PELAGO_WEB_SEARCH_PROVIDERS,
  validateWebSearchApiKey,
  type PelagoWebSearchApiProviderId,
  type PelagoWebSearchConfigSnapshot,
  type PelagoWebSearchProviderId,
  type PelagoWebSearchProviderKeyMeta,
  type PelagoWebSearchSaveConfigInput
} from '../../shared/ztc-bots/pelago-web-search-config'
import { writeFileDurable } from '../filesystem/durable-file-write'
import {
  createModelFabricKeyVault,
  defaultModelFabricDataDir,
  type ModelFabricKeyVault
} from '../model-fabric/model-fabric-key-vault'

const WEB_SEARCH_VAULT_FILE = 'pelago-web-search-keys.enc'
const WEB_SEARCH_CONFIG_FILE = 'pelago-web-search-config.json'
const KEY_SLOT = 'api-key'

type PersistedWebSearchConfig = {
  provider: PelagoWebSearchProviderId
  searxngBaseUrl: string | null
}

export type PelagoWebSearchResolvedRuntimeConfig = {
  provider: PelagoWebSearchProviderId
  searxngBaseUrl: string | null
  apiKey: string | null
}

export type PelagoWebSearchConfigStore = {
  getConfig: () => Promise<PelagoWebSearchConfigSnapshot>
  saveConfig: (input: PelagoWebSearchSaveConfigInput) => Promise<PelagoWebSearchConfigSnapshot>
  resolveRuntimeConfig: (
    overrideProvider?: PelagoWebSearchProviderId
  ) => Promise<PelagoWebSearchResolvedRuntimeConfig>
  getProviderKey: (provider: PelagoWebSearchApiProviderId) => Promise<string | null>
  listAllSecrets: () => Promise<string[]>
}

const VALID_PROVIDER_SET = new Set<string>(PELAGO_WEB_SEARCH_PROVIDERS)

async function readNonSecretConfig(configPath: string): Promise<PersistedWebSearchConfig> {
  try {
    const raw = await readFile(configPath, 'utf8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const rawProvider = typeof parsed?.provider === 'string' ? parsed.provider : 'auto'
    const provider: PelagoWebSearchProviderId = VALID_PROVIDER_SET.has(rawProvider)
      ? (rawProvider as PelagoWebSearchProviderId)
      : 'auto'
    const rawUrl = typeof parsed?.searxngBaseUrl === 'string' ? parsed.searxngBaseUrl : null
    const normalized = normalizeSearxngBaseUrl(rawUrl)
    return { provider, searxngBaseUrl: normalized.url }
  } catch {
    return { provider: 'auto', searxngBaseUrl: null }
  }
}

const configOrderQueues = new Map<string, Promise<unknown>>()

function inWebSearchConfigOrder<T>(configPath: string, fn: () => Promise<T>): Promise<T> {
  const prev = configOrderQueues.get(configPath) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  const tracked = next.finally(() => {
    if (configOrderQueues.get(configPath) === tracked) {
      configOrderQueues.delete(configPath)
    }
  })
  configOrderQueues.set(configPath, tracked)
  return next
}

async function writeNonSecretConfig(
  configPath: string,
  config: PersistedWebSearchConfig
): Promise<void> {
  mkdirSync(dirname(configPath), { recursive: true })
  const tmpPath = `${configPath}.tmp.${process.pid}.${randomUUID()}`
  await writeFileDurable(tmpPath, configPath, `${JSON.stringify(config, null, 2)}\n`)
  if (process.platform !== 'win32') {
    await chmod(configPath, 0o600).catch(() => undefined)
  }
}

export function createPelagoWebSearchConfigStore(
  dataDir: string = defaultModelFabricDataDir()
): PelagoWebSearchConfigStore {
  const vaultPath = join(dataDir, WEB_SEARCH_VAULT_FILE)
  const configPath = join(dataDir, WEB_SEARCH_CONFIG_FILE)
  const vault: ModelFabricKeyVault = createModelFabricKeyVault(vaultPath)

  const getConfig = async (): Promise<PelagoWebSearchConfigSnapshot> => {
    const [cfg, protection] = await Promise.all([
      readNonSecretConfig(configPath),
      vault.protection().catch(() => null)
    ])
    const entries = await Promise.all(
      PELAGO_WEB_SEARCH_API_PROVIDERS.map(async (provider) => {
        const key = await vault.getKey(provider, KEY_SLOT).catch(() => null)
        const tail = maskWebSearchKeyTail(key)
        const meta: PelagoWebSearchProviderKeyMeta = {
          hasKey: Boolean(key),
          ...(tail ? { keyTail: tail } : {})
        }
        return [provider, meta] as const
      })
    )
    const providers = Object.fromEntries(entries) as Record<
      PelagoWebSearchApiProviderId,
      PelagoWebSearchProviderKeyMeta
    >
    return {
      provider: cfg.provider,
      searxngBaseUrl: cfg.searxngBaseUrl,
      providers,
      protection
    }
  }

  return {
    getConfig,
    saveConfig(input) {
      return inWebSearchConfigOrder(configPath, async () => {
        const current = await readNonSecretConfig(configPath)
        const nextProvider = input.provider ?? current.provider
        let nextSearxngUrl = current.searxngBaseUrl
        if (input.searxngBaseUrl !== undefined) {
          const validated = normalizeSearxngBaseUrl(input.searxngBaseUrl)
          if (validated.error) {
            throw new Error(validated.error)
          }
          nextSearxngUrl = validated.url
        }
        const targetKeyProvider =
          input.keyProvider ?? (nextProvider !== 'auto' ? nextProvider : undefined)
        if (input.clearKey === true && targetKeyProvider) {
          await vault.deleteKey(targetKeyProvider, KEY_SLOT)
        } else if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
          if (!targetKeyProvider) {
            throw new Error('Select a search provider before saving an API key.')
          }
          const cleanKey = validateWebSearchApiKey(input.apiKey)
          await vault.setKey(targetKeyProvider, KEY_SLOT, cleanKey)
        }
        if (nextProvider !== current.provider || nextSearxngUrl !== current.searxngBaseUrl) {
          await writeNonSecretConfig(configPath, {
            provider: nextProvider,
            searxngBaseUrl: nextSearxngUrl
          })
        }
        return getConfig()
      })
    },
    async resolveRuntimeConfig(overrideProvider) {
      const cfg = await readNonSecretConfig(configPath)
      const provider = overrideProvider ?? cfg.provider
      if (provider === 'auto') {
        return { provider: 'auto', searxngBaseUrl: cfg.searxngBaseUrl, apiKey: null }
      }
      const apiKey = await vault.getKey(provider, KEY_SLOT).catch(() => null)
      return { provider, searxngBaseUrl: cfg.searxngBaseUrl, apiKey }
    },
    async getProviderKey(provider) {
      return vault.getKey(provider, KEY_SLOT).catch(() => null)
    },
    async listAllSecrets() {
      return vault.listAllSecrets ? await vault.listAllSecrets() : []
    }
  }
}

let sharedStore: PelagoWebSearchConfigStore | null = null

export function getHostPelagoWebSearchConfigStore(): PelagoWebSearchConfigStore {
  return (sharedStore ??= createPelagoWebSearchConfigStore())
}

/** Single-pass read of ALL stored Web Search API keys for tool scrubbing and shell sealing. */
export async function collectAllWebSearchVaultSecrets(): Promise<string[]> {
  try {
    return await getHostPelagoWebSearchConfigStore().listAllSecrets()
  } catch {
    return []
  }
}
