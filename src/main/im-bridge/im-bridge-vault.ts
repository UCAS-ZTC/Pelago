// Encrypted IM Bridge credential vault stored outside `bots/` reusing the crash-safe key vault.
import { join } from 'node:path'
import {
  maskImSecretTail,
  validateRawImSecret,
  type ImBridgeChannelId
} from '../../shared/im-bridge/im-bridge-schemas'
import type { SecretAtRestProtection } from '../../shared/secure-storage/secret-at-rest-protection'
import {
  createModelFabricKeyVault,
  defaultModelFabricDataDir,
  type ModelFabricKeyVault
} from '../model-fabric/model-fabric-key-vault'

const IM_VAULT_FILENAME = 'pelago-im-bridge-keys.enc'

const SLOT_BY_CHANNEL: Record<ImBridgeChannelId, string> = {
  feishu: 'app-secret',
  telegram: 'bot-token'
}

export const defaultImBridgeVaultPath = (dataDir: string = defaultModelFabricDataDir()): string =>
  join(dataDir, IM_VAULT_FILENAME)

export type ImBridgeSecretVault = {
  getSecret: (channel: ImBridgeChannelId) => Promise<string | null>
  setSecret: (channel: ImBridgeChannelId, rawSecret: string) => Promise<void>
  deleteSecret: (channel: ImBridgeChannelId) => Promise<void>
  getSecretMeta: (
    channel: ImBridgeChannelId
  ) => Promise<{ hasSecret: boolean; secretTail?: string }>
  listAllSecrets: () => Promise<string[]>
  protection: () => Promise<SecretAtRestProtection | null>
}

export function createImBridgeSecretVault(
  rawVaultPath: string = defaultImBridgeVaultPath()
): ImBridgeSecretVault {
  const backing: ModelFabricKeyVault = createModelFabricKeyVault(rawVaultPath)

  return {
    getSecret: (channel) => backing.getKey(channel, SLOT_BY_CHANNEL[channel]),
    setSecret: (channel, rawSecret) =>
      backing.setKey(channel, SLOT_BY_CHANNEL[channel], validateRawImSecret(rawSecret, channel)),
    deleteSecret: (channel) => backing.deleteKey(channel, SLOT_BY_CHANNEL[channel]),
    async getSecretMeta(channel) {
      const secret = await backing.getKey(channel, SLOT_BY_CHANNEL[channel])
      const tail = maskImSecretTail(secret)
      return { hasSecret: Boolean(secret), ...(tail ? { secretTail: tail } : {}) }
    },
    async listAllSecrets() {
      return backing.listAllSecrets ? await backing.listAllSecrets() : []
    },
    protection: () => backing.protection()
  }
}

let sharedImVault: ImBridgeSecretVault | null = null

export function getHostImBridgeSecretVault(): ImBridgeSecretVault {
  return (sharedImVault ??= createImBridgeSecretVault())
}

/** Single-pass read of ALL stored IM secrets for shell env sealing and tool output scrubbing. */
export async function collectAllImBridgeVaultSecrets(): Promise<string[]> {
  try {
    return await getHostImBridgeSecretVault().listAllSecrets()
  } catch {
    return []
  }
}

const SEALED_IM_ENV_NAMES = new Set([
  'FEISHU_APP_SECRET',
  'FEISHU_APP_ID',
  'FEISHU_ENCRYPT_KEY',
  'FEISHU_VERIFICATION_TOKEN',
  'LARK_APP_SECRET',
  'LARK_APP_ID',
  'LARK_ENCRYPT_KEY',
  'LARK_VERIFICATION_TOKEN',
  'TELEGRAM_BOT_TOKEN'
])

/** Removes IM bridge credential variables from a child process environment dictionary. */
export function stripImBridgeSecretEnv(
  env: Record<string, string | undefined>
): Record<string, string | undefined> {
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase()
    if (
      upper.startsWith('PELAGO_IM_') ||
      upper.startsWith('ORCA_IM_') ||
      SEALED_IM_ENV_NAMES.has(upper)
    ) {
      delete env[key]
    }
  }
  return env
}
