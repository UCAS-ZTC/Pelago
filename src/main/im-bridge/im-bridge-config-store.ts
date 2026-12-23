// Crash-safe JSON persistence for non-secret IM Bridge channel configs & owner bindings (outside `bots/`).
import { join, resolve } from 'node:path'
import {
  defaultImBridgeConfigFile,
  defaultImBridgeVoiceConfig,
  ImBridgeConfigFileSchema,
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
  const settled = run.then(
    () => undefined,
    () => undefined
  )
  configFileQueues.set(key, settled)
  void settled.then(() => {
    if (configFileQueues.get(key) === settled) {
      configFileQueues.delete(key)
    }
  })
  return run
}

function validateConfigFile(parsed: unknown): ImBridgeConfigFile | null {
  const res = ImBridgeConfigFileSchema.safeParse(parsed)
  return res.success ? res.data : null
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
  pushSubscriptions: Partial<ImBridgePushSubscriptions>
}>

export type ImVoiceConfigUpdateInput = Partial<{
  enabled: boolean
  languageHint: string | null
}>

export type ImBridgeConfigStore = {
  readConfig: () => Promise<{
    config: ImBridgeConfigFile
    recoveredFromBackup: boolean
    recoveryReason?: string
  }>
  updateFeishu: (patch: FeishuConfigUpdateInput) => Promise<ImBridgeConfigFile>
  updateTelegram: (patch: TelegramConfigUpdateInput) => Promise<ImBridgeConfigFile>
  updateVoice: (patch: ImVoiceConfigUpdateInput) => Promise<ImBridgeConfigFile>
  setPairedOwner: (
    channel: ImBridgeChannelId,
    owner: ImBridgeOwnerBinding | null
  ) => Promise<ImBridgeConfigFile>
  setActiveBotId: (
    channel: ImBridgeChannelId,
    botId: string | undefined
  ) => Promise<ImBridgeConfigFile>
  setTelegramBotUsername: (username: string | undefined) => Promise<void>
  readonly vault: ImBridgeSecretVault
}

function cleanOptionalText(val: string | null | undefined): string | undefined {
  if (typeof val !== 'string') {
    return undefined
  }
  const trimmed = val.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function cleanOptionalBaseUrl(val: string | null | undefined): string | undefined {
  const clean = cleanOptionalText(val)
  return clean ? normalizeImBridgeBaseUrl(clean) : undefined
}

function cleanOptionalBriefingTime(val: string | null | undefined): string | undefined {
  const clean = cleanOptionalText(val)
  if (!clean) {
    return undefined
  }
  if (!isValidImBriefingTime(clean)) {
    throw new Error('Briefing time must use 24-hour HH:MM format (e.g. 09:00).')
  }
  return clean
}

function applyOptionalStringPatch<T extends Record<string, unknown>, K extends keyof T>(
  target: T,
  key: K,
  raw: string | null | undefined,
  cleanFn: (val: string | null | undefined) => string | undefined
): void {
  if (raw === undefined) {
    return
  }
  const clean = cleanFn(raw)
  if (clean) {
    ;(target as Record<string, unknown>)[String(key)] = clean
  } else {
    delete target[key]
  }
}

function applyCommonChannelPatches(
  target: FeishuChannelStoredConfig | TelegramChannelStoredConfig,
  patch: Pick<FeishuConfigUpdateInput, 'defaultBotId' | 'customBaseUrl' | 'briefingTime'>
): void {
  applyOptionalStringPatch(target, 'defaultBotId', patch.defaultBotId, cleanOptionalText)
  applyOptionalStringPatch(target, 'customBaseUrl', patch.customBaseUrl, cleanOptionalBaseUrl)
  applyOptionalStringPatch(target, 'briefingTime', patch.briefingTime, cleanOptionalBriefingTime)
}

export function createImBridgeConfigStore(options?: {
  dataDir?: string
  configPath?: string
  vault?: ImBridgeSecretVault
}): ImBridgeConfigStore {
  const dataDir = options?.dataDir ?? defaultModelFabricDataDir()
  const configPath = resolve(options?.configPath ?? defaultImBridgeConfigPath(dataDir))
  const vault = options?.vault ?? createImBridgeSecretVault(defaultImBridgeVaultPath(dataDir))

  const serialized = <T>(task: () => Promise<T>): Promise<T> => runKeyedConfigOp(configPath, task)

  async function loadUnlocked(): Promise<{
    config: ImBridgeConfigFile
    recoveredFromBackup: boolean
    recoveryReason?: string
  }> {
    const read = await readLastGoodJson(configPath, validateConfigFile)
    if (read.status === 'missing') {
      return { config: defaultImBridgeConfigFile(), recoveredFromBackup: false }
    }
    if (read.status === 'recovered') {
      return { config: read.value, recoveredFromBackup: true, recoveryReason: read.reason }
    }
    return { config: read.value, recoveredFromBackup: false }
  }

  async function saveUnlocked(next: ImBridgeConfigFile): Promise<ImBridgeConfigFile> {
    const parsed = ImBridgeConfigFileSchema.parse(next)
    await writeLastGoodJson(configPath, parsed, validateConfigFile)
    return parsed
  }

  /** Mutates vault and JSON config atomically, rolling back the vault entry if config save fails. */
  async function commitWithSecret(
    channel: ImBridgeChannelId,
    secretUpdate: string | null | undefined,
    buildNext: (config: ImBridgeConfigFile) => ImBridgeConfigFile
  ): Promise<ImBridgeConfigFile> {
    const validatedSecret =
      typeof secretUpdate === 'string' ? validateRawImSecret(secretUpdate, channel) : secretUpdate
    const { config } = await loadUnlocked()
    const validatedConfig = ImBridgeConfigFileSchema.parse(buildNext(config))
    if (validatedSecret === undefined) {
      return saveUnlocked(validatedConfig)
    }
    const previousSecret = await vault.getSecret(channel)
    await (validatedSecret === null
      ? vault.deleteSecret(channel)
      : vault.setSecret(channel, validatedSecret))
    try {
      return await saveUnlocked(validatedConfig)
    } catch (err) {
      await (
        previousSecret !== null
          ? vault.setSecret(channel, previousSecret)
          : vault.deleteSecret(channel)
      ).catch(() => undefined)
      throw err
    }
  }

  return {
    vault,
    readConfig: () => serialized(() => loadUnlocked()),
    updateFeishu: (patch) =>
      serialized(() =>
        commitWithSecret('feishu', patch.appSecret, (config) => {
          const prev = config.feishu
          const nextFeishu: FeishuChannelStoredConfig = {
            ...prev,
            ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
            ...(patch.domain !== undefined ? { domain: patch.domain } : {}),
            ...(patch.appId !== undefined ? { appId: patch.appId.trim() } : {}),
            ...(patch.allowPrivateNetwork !== undefined
              ? { allowPrivateNetwork: patch.allowPrivateNetwork }
              : {}),
            ...(patch.useSystemProxy !== undefined
              ? { useSystemProxy: patch.useSystemProxy }
              : {}),
            ...(patch.pushSubscriptions
              ? { pushSubscriptions: { ...prev.pushSubscriptions, ...patch.pushSubscriptions } }
              : {})
          }
          applyCommonChannelPatches(nextFeishu, patch)
          return { ...config, feishu: nextFeishu }
        })
      ),
    updateTelegram: (patch) =>
      serialized(() =>
        commitWithSecret('telegram', patch.botToken, (config) => {
          const prev = config.telegram
          const nextTg: TelegramChannelStoredConfig = {
            ...prev,
            ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {}),
            ...(patch.allowPrivateNetwork !== undefined
              ? { allowPrivateNetwork: patch.allowPrivateNetwork }
              : {}),
            ...(patch.useSystemProxy !== undefined ? { useSystemProxy: patch.useSystemProxy } : {}),
            ...(patch.pushSubscriptions
              ? { pushSubscriptions: { ...prev.pushSubscriptions, ...patch.pushSubscriptions } }
              : {})
          }
          applyCommonChannelPatches(nextTg, patch)
          if (patch.botUsername !== undefined) {
            applyOptionalStringPatch(nextTg, 'botUsername', patch.botUsername, cleanOptionalText)
          } else if (patch.botToken !== undefined) {
            delete nextTg.botUsername
          }
          return { ...config, telegram: nextTg }
        })
      ),
    updateVoice: (patch) =>
      serialized(async () => {
        const { config } = await loadUnlocked()
        const prev = config.voice ?? defaultImBridgeVoiceConfig()
        const nextVoice: ImBridgeVoiceConfig = {
          ...prev,
          ...(patch.enabled !== undefined ? { enabled: patch.enabled } : {})
        }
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
        if (!target.pairedOwner) {
          return config
        }
        const nextOwner: ImBridgeOwnerBinding = { ...target.pairedOwner }
        applyOptionalStringPatch(nextOwner, 'activeBotId', botId ?? null, cleanOptionalText)
        return saveUnlocked({ ...config, [channel]: { ...target, pairedOwner: nextOwner } })
      }),
    setTelegramBotUsername: (username) =>
      serialized(async () => {
        const { config } = await loadUnlocked()
        const clean = cleanOptionalText(username)
        if (config.telegram.botUsername === clean) {
          return
        }
        const nextTg: TelegramChannelStoredConfig = { ...config.telegram }
        if (clean) {
          nextTg.botUsername = clean
        } else {
          delete nextTg.botUsername
        }
        await saveUnlocked({ ...config, telegram: nextTg })
      })
  }
}
