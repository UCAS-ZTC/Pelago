// Crash-safe JSON persistence for non-secret IM Bridge channel configs & owner bindings (outside `bots/`).
import { join, resolve } from 'node:path'
import {
  defaultImBridgeConfigFile,
  defaultImBridgeVoiceConfig,
  ImBridgeConfigFileSchema,
  isSafeImChannelId,
  isValidImBriefingTime,
  normalizeImBridgeBaseUrl,
  validateRawImSecret,
  type FeishuChannelStoredConfig,
  type ImBridgeChannelId,
  type ImBridgeConfigFile,
  type ImBridgeOwnerBinding,
  type ImBridgePushSubscriptions,
  type ImBridgeVoiceConfig,
  type TelegramChannelStoredConfig
} from '../../shared/im-bridge/im-bridge-schemas'
import {
  normalizeFileQueueKey,
  readLastGoodJson,
  writeLastGoodJson
} from '../model-fabric/lastgood-json-file'
import { defaultModelFabricDataDir } from '../model-fabric/model-fabric-key-vault'
import {
  defaultImChannelAdapterRegistry,
  type ImChannelAdapterRegistry,
  type ImChannelConfigPatchHelpers
} from './im-bridge-adapter-registry'
import {
  createImBridgeSecretVault,
  defaultImBridgeVaultPath,
  type ImBridgeSecretVault
} from './im-bridge-vault'

const CONFIG_FILENAME = 'pelago-im-bridge.json'
const configFileQueues = new Map<string, Promise<unknown>>()

export const defaultImBridgeConfigPath = (dataDir: string = defaultModelFabricDataDir()): string =>
  join(dataDir, CONFIG_FILENAME)

function runKeyedConfigOp<T>(filePath: string, task: () => Promise<T>): Promise<T> {
  const key = normalizeFileQueueKey(filePath)
  const prior = configFileQueues.get(key) ?? Promise.resolve()
  const run = prior.then(task, task)
  const settled = run.then(() => undefined, () => undefined)
  configFileQueues.set(key, settled)
  void settled.then(() => { if (configFileQueues.get(key) === settled) { configFileQueues.delete(key) } })
  return run
}

function validateConfigFile(parsed: unknown): ImBridgeConfigFile | null {
  const res = ImBridgeConfigFileSchema.safeParse(parsed)
  return res.success ? res.data : null
}

function validateExtensionChannelsFile(parsed: unknown): Record<string, Record<string, unknown>> | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) { return null }
  const out: Record<string, Record<string, unknown>> = {}
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) { out[k] = v as Record<string, unknown> }
  }
  return out
}

export type FeishuConfigUpdateInput = Partial<{
  enabled: boolean
  domain: FeishuChannelStoredConfig['domain']
  appId: string
  appSecret: string | null
  defaultBotId: string | null
  customBaseUrl: string | null
  allowPrivateNetwork: boolean
  useSystemProxy: boolean
  briefingTime: string | null
  replyInThread: boolean
  allowedUserIds: string[]
  allowedChatIds: string[]
  pushSubscriptions: Partial<ImBridgePushSubscriptions>
}>

export type TelegramConfigUpdateInput = Partial<{
  enabled: boolean
  botToken: string | null
  defaultBotId: string | null
  customBaseUrl: string | null
  allowPrivateNetwork: boolean
  useSystemProxy: boolean
  botUsername: string | null
  briefingTime: string | null
  replyInThread: boolean
  allowedUserIds: string[]
  allowedChatIds: string[]
  pushSubscriptions: Partial<ImBridgePushSubscriptions>
}>

export type ImVoiceConfigUpdateInput = Partial<{ enabled: boolean; languageHint: string | null }>

export type ImBridgeConfigStore = {
  readConfig: () => Promise<{ config: ImBridgeConfigFile; recoveredFromBackup: boolean; recoveryReason?: string }>
  readChannelConfig: (channel: string) => Promise<Record<string, unknown>>
  readChannelSecret: (channel: string) => Promise<string | null>
  updateChannel: (channel: string, patch: Record<string, unknown>) => Promise<Record<string, unknown>>
  updateFeishu: (patch: FeishuConfigUpdateInput) => Promise<ImBridgeConfigFile>
  updateTelegram: (patch: TelegramConfigUpdateInput) => Promise<ImBridgeConfigFile>
  updateVoice: (patch: ImVoiceConfigUpdateInput) => Promise<ImBridgeConfigFile>
  setPairedOwner: (channel: ImBridgeChannelId, owner: ImBridgeOwnerBinding | null) => Promise<ImBridgeConfigFile>
  setActiveBotId: (channel: ImBridgeChannelId, botId: string | undefined) => Promise<ImBridgeConfigFile>
  setTelegramBotUsername: (username: string | undefined) => Promise<void>
  readonly vault: ImBridgeSecretVault
}

function cleanOptionalText(val: string | null | undefined): string | undefined {
  if (typeof val !== 'string') { return undefined }
  const trimmed = val.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function cleanOptionalBaseUrl(val: string | null | undefined): string | undefined {
  const clean = cleanOptionalText(val)
  return clean ? normalizeImBridgeBaseUrl(clean) : undefined
}

function cleanOptionalBriefingTime(val: string | null | undefined): string | undefined {
  const clean = cleanOptionalText(val)
  if (!clean) { return undefined }
  if (!isValidImBriefingTime(clean)) {
    throw new Error('Briefing time must use 24-hour HH:MM format (e.g. 09:00).')
  }
  return clean
}

function applyOptionalStringPatch<T extends Record<string, unknown>, K extends keyof T>(
  target: T, key: K, raw: string | null | undefined,
  cleanFn: (val: string | null | undefined) => string | undefined
): void {
  if (raw === undefined) { return }
  const clean = cleanFn(raw)
  if (clean) {
    ;(target as Record<string, unknown>)[String(key)] = clean
  } else {
    delete target[key]
  }
}

function applyCommonChannelPatches(target: Record<string, unknown>, patch: Record<string, unknown>): void {
  applyOptionalStringPatch(target, 'defaultBotId', patch.defaultBotId as string | null | undefined, cleanOptionalText)
  applyOptionalStringPatch(target, 'customBaseUrl', patch.customBaseUrl as string | null | undefined, cleanOptionalBaseUrl)
  applyOptionalStringPatch(target, 'briefingTime', patch.briefingTime as string | null | undefined, cleanOptionalBriefingTime)
}

const CHANNEL_PATCH_HELPERS: ImChannelConfigPatchHelpers = {
  cleanOptionalText, cleanOptionalBaseUrl, cleanOptionalBriefingTime, applyOptionalStringPatch, applyCommonChannelPatches
}

export function createImBridgeConfigStore(options?: {
  dataDir?: string
  configPath?: string
  vault?: ImBridgeSecretVault
  registry?: ImChannelAdapterRegistry
}): ImBridgeConfigStore {
  const dataDir = options?.dataDir ?? defaultModelFabricDataDir()
  const configPath = resolve(options?.configPath ?? defaultImBridgeConfigPath(dataDir))
  const extConfigPath = `${configPath}.channels.json`
  const vault = options?.vault ?? createImBridgeSecretVault(defaultImBridgeVaultPath(dataDir))
  const registry = options?.registry ?? defaultImChannelAdapterRegistry
  const extSecrets = new Map<string, string>()

  const serialized = <T>(task: () => Promise<T>): Promise<T> => runKeyedConfigOp(configPath, task)

  async function loadUnlocked() {
    const read = await readLastGoodJson(configPath, validateConfigFile)
    if (read.status === 'missing') { return { config: defaultImBridgeConfigFile(), recoveredFromBackup: false } }
    if (read.status === 'recovered') { return { config: read.value, recoveredFromBackup: true, recoveryReason: read.reason } }
    return { config: read.value, recoveredFromBackup: false }
  }

  async function saveUnlocked(next: ImBridgeConfigFile): Promise<ImBridgeConfigFile> {
    const parsed = ImBridgeConfigFileSchema.parse(next)
    await writeLastGoodJson(configPath, parsed, validateConfigFile)
    return parsed
  }

  async function loadExtUnlocked(): Promise<Record<string, Record<string, unknown>>> {
    const read = await readLastGoodJson(extConfigPath, validateExtensionChannelsFile)
    return read.status === 'missing' ? {} : read.value
  }

  /** Mutates vault and JSON config atomically, rolling back the vault entry if config save fails. */
  async function commitWithSecret(
    channel: ImBridgeChannelId,
    secretUpdate: string | null | undefined,
    buildNext: (config: ImBridgeConfigFile) => ImBridgeConfigFile
  ): Promise<ImBridgeConfigFile> {
    const validatedSecret = typeof secretUpdate === 'string' ? validateRawImSecret(secretUpdate, channel) : secretUpdate
    const { config } = await loadUnlocked()
    const validatedConfig = ImBridgeConfigFileSchema.parse(buildNext(config))
    if (validatedSecret === undefined) { return saveUnlocked(validatedConfig) }
    const previousSecret = await vault.getSecret(channel)
    await (validatedSecret === null ? vault.deleteSecret(channel) : vault.setSecret(channel, validatedSecret))
    try {
      return await saveUnlocked(validatedConfig)
    } catch (err) {
      await (previousSecret !== null ? vault.setSecret(channel, previousSecret) : vault.deleteSecret(channel)).catch(() => undefined)
      throw err
    }
  }

  const updateChannel = (channel: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> =>
    serialized(async () => {
      const adapter = registry.require(channel)
      const secretUpdate = adapter.extractSecretPatch(patch)
      if (isSafeImChannelId(channel)) {
        const saved = await commitWithSecret(channel, secretUpdate, (config) => {
          const prev = config[channel] as unknown as Record<string, unknown>
          const nextChannel = adapter.applyConfigPatch(prev, patch, CHANNEL_PATCH_HELPERS)
          return { ...config, [channel]: nextChannel } as ImBridgeConfigFile
        })
        return saved[channel] as unknown as Record<string, unknown>
      }
      const extAll = await loadExtUnlocked()
      const prev = extAll[channel] ?? adapter.defaultConfig()
      const nextChannel = adapter.applyConfigPatch(prev, patch, CHANNEL_PATCH_HELPERS)
      if (typeof secretUpdate === 'string') { extSecrets.set(channel, validateRawImSecret(secretUpdate)) }
      else if (secretUpdate === null) { extSecrets.delete(channel) }
      await writeLastGoodJson(extConfigPath, { ...extAll, [channel]: nextChannel }, validateExtensionChannelsFile)
      return nextChannel
    })

  return {
    vault,
    readConfig: () => serialized(() => loadUnlocked()),
    readChannelConfig: (channel) =>
      serialized(async () => {
        const adapter = registry.require(channel)
        if (isSafeImChannelId(channel)) {
          return (await loadUnlocked()).config[channel] as unknown as Record<string, unknown>
        }
        return (await loadExtUnlocked())[channel] ?? adapter.defaultConfig()
      }),
    readChannelSecret: async (channel) =>
      isSafeImChannelId(channel) ? vault.getSecret(channel).catch(() => null) : (extSecrets.get(channel) ?? null),
    updateChannel,
    updateFeishu: async (patch) => {
      await updateChannel('feishu', patch as Record<string, unknown>)
      return (await serialized(() => loadUnlocked())).config
    },
    updateTelegram: async (patch) => {
      await updateChannel('telegram', patch as Record<string, unknown>)
      return (await serialized(() => loadUnlocked())).config
    },
    updateVoice: (patch) =>
      serialized(async () => {
        const { config } = await loadUnlocked()
        const prev = config.voice ?? defaultImBridgeVoiceConfig()
        const nextVoice: ImBridgeVoiceConfig = { ...prev, ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}) }
        applyOptionalStringPatch(nextVoice, 'languageHint', patch.languageHint, cleanOptionalText)
        return saveUnlocked({ ...config, voice: nextVoice })
      }),
    setPairedOwner: (channel, owner) =>
      serialized(async () => {
        const { config } = await loadUnlocked()
        return saveUnlocked({ ...config, [channel]: { ...config[channel], pairedOwner: owner } })
      }),
    setActiveBotId: (channel, botId) =>
      serialized(async () => {
        const { config } = await loadUnlocked()
        const target = config[channel]
        if (!target.pairedOwner) { return config }
        const nextOwner: ImBridgeOwnerBinding = { ...target.pairedOwner }
        applyOptionalStringPatch(nextOwner, 'activeBotId', botId ?? null, cleanOptionalText)
        return saveUnlocked({ ...config, [channel]: { ...target, pairedOwner: nextOwner } })
      }),
    setTelegramBotUsername: (username) =>
      serialized(async () => {
        const { config } = await loadUnlocked()
        const clean = cleanOptionalText(username)
        if (config.telegram.botUsername === clean) { return }
        const nextTg: TelegramChannelStoredConfig = { ...config.telegram }
        if (clean) { nextTg.botUsername = clean } else { delete nextTg.botUsername }
        await saveUnlocked({ ...config, telegram: nextTg })
      })
  }
}
