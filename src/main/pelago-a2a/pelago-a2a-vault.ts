// Encrypted OS keyring credential vault for Pelago A2A server client tokens and outbound peer bearer tokens.
import { join } from 'node:path'
import type { SecretAtRestProtection } from '../../shared/secure-storage/secret-at-rest-protection'
import {
  createModelFabricKeyVault,
  defaultModelFabricDataDir,
  type ModelFabricKeyVault
} from '../model-fabric/model-fabric-key-vault'

const A2A_VAULT_FILENAME = 'pelago-a2a-keys.enc'
const SERVER_NS = 'a2a-server-token'
const PEER_NS = 'a2a-peer-token'

export const defaultPelagoA2aVaultPath = (dataDir: string = defaultModelFabricDataDir()): string =>
  join(dataDir, A2A_VAULT_FILENAME)

export function maskA2aTokenTail(raw: string | null | undefined): string {
  const codePoints = [...(raw?.trim() ?? '')]
  if (codePoints.length <= 8) {
    return '••••'
  }
  return `••••${codePoints.slice(-4).join('')}`
}

export type PelagoA2aSecretVault = {
  getServerToken: (tokenId: string) => Promise<string | null>
  setServerToken: (tokenId: string, rawToken: string) => Promise<void>
  deleteServerToken: (tokenId: string) => Promise<void>
  getPeerToken: (peerId: string) => Promise<string | null>
  setPeerToken: (peerId: string, rawToken: string) => Promise<void>
  deletePeerToken: (peerId: string) => Promise<void>
  listAllSecrets: () => Promise<string[]>
  protection: () => Promise<SecretAtRestProtection | null>
}

export function createPelagoA2aSecretVault(
  rawVaultPath: string = defaultPelagoA2aVaultPath()
): PelagoA2aSecretVault {
  const backing: ModelFabricKeyVault = createModelFabricKeyVault(rawVaultPath)
  return {
    getServerToken: (tokenId) => backing.getKey(SERVER_NS, tokenId),
    setServerToken: (tokenId, rawToken) => backing.setKey(SERVER_NS, tokenId, rawToken.trim()),
    deleteServerToken: (tokenId) => backing.deleteKey(SERVER_NS, tokenId),
    getPeerToken: (peerId) => backing.getKey(PEER_NS, peerId),
    setPeerToken: (peerId, rawToken) => backing.setKey(PEER_NS, peerId, rawToken.trim()),
    deletePeerToken: (peerId) => backing.deleteKey(PEER_NS, peerId),
    listAllSecrets: async () => (backing.listAllSecrets ? await backing.listAllSecrets() : []),
    protection: () => backing.protection()
  }
}

let sharedA2aVault: PelagoA2aSecretVault | null = null

export function getHostPelagoA2aSecretVault(): PelagoA2aSecretVault {
  return (sharedA2aVault ??= createPelagoA2aSecretVault())
}

/** Single-pass read of all stored A2A bearer tokens for shell sealing & tool output scrubbing. */
export async function collectAllPelagoA2aVaultSecrets(): Promise<string[]> {
  try {
    return await getHostPelagoA2aSecretVault().listAllSecrets()
  } catch {
    return []
  }
}

/** Strips Pelago A2A credential environment variables from child process environments. */
export function stripPelagoA2aSecretEnv(
  env: Record<string, string | undefined>
): Record<string, string | undefined> {
  for (const key of Object.keys(env)) {
    const upper = key.toUpperCase()
    if (upper.startsWith('PELAGO_A2A_') || upper.startsWith('ORCA_A2A_')) {
      delete env[key]
    }
  }
  return env
}
