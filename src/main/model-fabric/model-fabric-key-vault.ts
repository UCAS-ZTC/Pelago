// Encrypted multi-key API key vault stored outside `bots/` with last-good `.bak` crash recovery.
import { open, readFile, rm, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { renameFileWithWindowsRetryAsync } from '../../shared/file-write/windows-retry-file-operations'
import type { SecretAtRestProtection } from '../../shared/secure-storage/secret-at-rest-protection'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import {
  isSafeModelFabricProviderId,
  validateRawApiKey
} from '../../shared/model-fabric/model-fabric-schemas'
import { botsRootFolder } from '../bots/bot-home'
import {
  credentialFileExists,
  hardenCredentialFile,
  inCredentialFileOrder,
  stageCredentialFile
} from '../credentials/credential-file-io'
import { pruneOldQuarantinedFiles, quarantinedBadPathOf } from './lastgood-json-file'
import {
  ModelFabricVaultError,
  VAULT_ENCRYPTED_HEAD,
  VAULT_PLAINTEXT_HEAD,
  decodeVaultEnvelope,
  emptyVaultKeys,
  encodeVaultEnvelope,
  vaultSlotOf,
  type VaultPayload
} from './model-fabric-vault-envelope'

export { ModelFabricVaultError } from './model-fabric-vault-envelope'

const VAULT_FILENAME = 'pelago-model-fabric-keys.enc'
const MAX_VAULT_BYTES = 4 * 1024 * 1024

type PriorVaultState = {
  payload: VaultPayload
  primaryRaw: Buffer | null
  primaryOversized: boolean
  primaryValid: boolean
  primaryEncrypted: boolean
}

type BoundedVaultFile =
  | { kind: 'missing' }
  | { kind: 'oversized' }
  | { kind: 'data'; bytes: Buffer }

export const defaultModelFabricDataDir = (): string => dirname(botsRootFolder())
export const defaultModelFabricVaultPath = (
  dataDir: string = defaultModelFabricDataDir()
): string => join(dataDir, VAULT_FILENAME)

async function readRawBounded(filePath: string): Promise<BoundedVaultFile> {
  try {
    const info = await stat(filePath)
    if (info.size > MAX_VAULT_BYTES) {
      return { kind: 'oversized' }
    }
    return { kind: 'data', bytes: await readFile(filePath) }
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
      return { kind: 'missing' }
    }
    throw error
  }
}

async function readHeadString(filePath: string): Promise<string> {
  const handle = await open(filePath, 'r')
  try {
    const buf = Buffer.allocUnsafe(VAULT_ENCRYPTED_HEAD.length + 4)
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

export type ModelFabricKeyVault = {
  listAllSecrets?: () => Promise<string[]>
  getKey: (providerId: string, keyId: string) => Promise<string | null>
  setKey: (providerId: string, keyId: string, rawSecret: string) => Promise<void>
  deleteKey: (providerId: string, keyId: string) => Promise<void>
  deleteProviderKeys: (providerId: string) => Promise<void>
  listKeyIds: (providerId: string) => Promise<string[]>
  protection: () => Promise<SecretAtRestProtection | null>
}

export function createModelFabricKeyVault(
  rawVaultPath: string = defaultModelFabricVaultPath()
): ModelFabricKeyVault {
  const vaultPath = resolve(rawVaultPath)
  const bakPath = `${vaultPath}.bak`

  async function readState(): Promise<PriorVaultState> {
    const primary = await readRawBounded(vaultPath)
    if (primary.kind === 'missing') {
      return {
        payload: { version: 1, keys: emptyVaultKeys() },
        primaryRaw: null,
        primaryOversized: false,
        primaryValid: true,
        primaryEncrypted: false
      }
    }
    await hardenCredentialFile(vaultPath)
    const head =
      primary.kind === 'data'
        ? primary.bytes.subarray(0, VAULT_ENCRYPTED_HEAD.length).toString('utf8')
        : await readHeadString(vaultPath).catch(() => '')
    const isEncryptedHead = head.startsWith(VAULT_ENCRYPTED_HEAD)

    let primaryErr: unknown
    if (primary.kind === 'data') {
      try {
        const decoded = decodeVaultEnvelope(primary.bytes)
        return {
          payload: decoded.payload,
          primaryRaw: primary.bytes,
          primaryOversized: false,
          primaryValid: true,
          primaryEncrypted: decoded.kind === 'encrypted'
        }
      } catch (error) {
        primaryErr = error
      }
    } else {
      primaryErr = new ModelFabricVaultError('Vault file exceeds maximum allowed size.')
    }

    if (isEncryptedHead && !getSecretStore().isEncryptionAvailable()) {
      throw primaryErr
    }
    const bak = await readRawBounded(bakPath).catch(() => ({ kind: 'missing' as const }))
    if (bak.kind === 'data') {
      await hardenCredentialFile(bakPath).catch(() => undefined)
      const decodedBak = decodeVaultEnvelope(bak.bytes)
      if (isEncryptedHead && decodedBak.kind !== 'encrypted') {
        throw primaryErr
      }
      return {
        payload: decodedBak.payload,
        primaryRaw: primary.kind === 'data' ? primary.bytes : null,
        primaryOversized: primary.kind === 'oversized',
        primaryValid: false,
        primaryEncrypted: isEncryptedHead || decodedBak.kind === 'encrypted'
      }
    }
    throw primaryErr
  }

  async function writeState(next: VaultPayload, prior: PriorVaultState): Promise<void> {
    const nextEmpty = Object.keys(next.keys).length === 0
    if (prior.primaryEncrypted && !nextEmpty && !getSecretStore().isEncryptionAvailable()) {
      throw new ModelFabricVaultError(
        'Refusing to downgrade sealed vault while encryption is unavailable.'
      )
    }
    if (!prior.primaryValid) {
      if (prior.primaryOversized) {
        await renameFileWithWindowsRetryAsync(vaultPath, quarantinedBadPathOf(vaultPath))
      } else if (prior.primaryRaw !== null) {
        await stageCredentialFile(quarantinedBadPathOf(vaultPath), prior.primaryRaw, {
          durable: true,
          createDirectory: true
        })
      }
      await pruneOldQuarantinedFiles(vaultPath)
    } else if (!nextEmpty && prior.primaryRaw !== null) {
      const currentBak = await readRawBounded(bakPath).catch(() => ({ kind: 'missing' as const }))
      if (currentBak.kind !== 'data' || !currentBak.bytes.equals(prior.primaryRaw)) {
        await stageCredentialFile(bakPath, prior.primaryRaw, {
          durable: true,
          createDirectory: true
        })
      }
    }
    if (nextEmpty) {
      await rm(bakPath, { force: true })
      await rm(vaultPath, { force: true })
      return
    }
    await stageCredentialFile(vaultPath, encodeVaultEnvelope(next), {
      durable: true,
      createDirectory: true
    })
  }

  return {
    listAllSecrets: () =>
      inCredentialFileOrder(vaultPath, async () => {
        const { payload } = await readState()
        const out = new Set<string>()
        for (const val of Object.values(payload.keys)) {
          const trimmed = typeof val === 'string' ? val.trim() : ''
          if (trimmed.length >= 3) {
            out.add(trimmed)
          }
        }
        return [...out]
      }),

    getKey: (providerId, keyId) =>
      inCredentialFileOrder(vaultPath, async () => {
        const slot = vaultSlotOf(providerId, keyId)
        const { payload } = await readState()
        return Object.hasOwn(payload.keys, slot) ? payload.keys[slot]! : null
      }),

    setKey: (providerId, keyId, rawSecret) =>
      inCredentialFileOrder(vaultPath, async () => {
        const slot = vaultSlotOf(providerId, keyId)
        const err = validateRawApiKey(rawSecret)
        if (err) {
          throw new ModelFabricVaultError(err)
        }
        const prior = await readState()
        const keys = Object.assign(emptyVaultKeys(), prior.payload.keys, {
          [slot]: rawSecret.trim()
        })
        await writeState({ version: 1, keys }, prior)
      }),

    deleteKey: (providerId, keyId) =>
      inCredentialFileOrder(vaultPath, async () => {
        const slot = vaultSlotOf(providerId, keyId)
        const prior = await readState()
        if (!Object.hasOwn(prior.payload.keys, slot)) {
          return
        }
        const keys = Object.assign(emptyVaultKeys(), prior.payload.keys)
        delete keys[slot]
        await writeState({ version: 1, keys }, prior)
      }),

    deleteProviderKeys: (providerId) =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!isSafeModelFabricProviderId(providerId)) {
          throw new ModelFabricVaultError('Invalid providerId.')
        }
        const prior = await readState()
        const prefix = `${providerId}:`
        const keys = emptyVaultKeys()
        let removed = false
        for (const [k, v] of Object.entries(prior.payload.keys)) {
          if (k.startsWith(prefix)) {
            removed = true
          } else {
            keys[k] = v
          }
        }
        if (removed) {
          await writeState({ version: 1, keys }, prior)
        }
      }),

    listKeyIds: (providerId) =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!isSafeModelFabricProviderId(providerId)) {
          return []
        }
        const prefix = `${providerId}:`
        return Object.keys((await readState()).payload.keys)
          .filter((slot) => slot.startsWith(prefix))
          .map((slot) => slot.slice(prefix.length))
      }),

    protection: () =>
      inCredentialFileOrder(vaultPath, async () => {
        if (!(await credentialFileExists(vaultPath))) {
          return null
        }
        const head = await readHeadString(vaultPath).catch(() => '')
        return head.startsWith(VAULT_ENCRYPTED_HEAD)
          ? 'sealed'
          : head.startsWith(VAULT_PLAINTEXT_HEAD)
            ? 'plaintext'
            : null
      })
  }
}
