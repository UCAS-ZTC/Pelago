// Encrypted local credential store for Azure DevOps PAT/tokens under ~/.pelago/azure-devops-credential.enc.
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { pelagoHomeFolder } from '../data-places/data-places-in-force'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import {
  credentialFileExists,
  hardenCredentialFile,
  inCredentialFileOrder,
  stageCredentialFile
} from '../credentials/credential-file-io'

export type AzureDevOpsStoredCredential = {
  pat: string | null
  accessToken: string | null
  apiBaseUrl: string | null
  username: string | null
}

let cachedCredential: AzureDevOpsStoredCredential | null = null
let loadedFromDisk = false
let customSecretPathOverride: string | null = null

export function getAzureDevOpsCredentialPath(): string {
  return customSecretPathOverride ?? join(pelagoHomeFolder(), 'azure-devops-credential.enc')
}

/** @internal - exposed for tests only */
export function _setAzureDevOpsCredentialPathForTest(path: string | null): void {
  customSecretPathOverride = path
  cachedCredential = null
  loadedFromDisk = false
}

function trimOptional(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function parseEnvelope(rawText: string): AzureDevOpsStoredCredential | null {
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const rec = parsed as Record<string, unknown>
    const credential: AzureDevOpsStoredCredential = {
      pat: trimOptional(rec.pat),
      accessToken: trimOptional(rec.accessToken),
      apiBaseUrl: trimOptional(rec.apiBaseUrl),
      username: trimOptional(rec.username)
    }
    return credential.pat || credential.accessToken || credential.apiBaseUrl || credential.username
      ? credential
      : null
  } catch {
    return null
  }
}

export function getCachedAzureDevOpsCredential(): AzureDevOpsStoredCredential | null {
  return cachedCredential
}

export async function ensureAzureDevOpsCredentialLoaded(): Promise<AzureDevOpsStoredCredential | null> {
  if (loadedFromDisk) {
    return cachedCredential
  }
  const path = getAzureDevOpsCredentialPath()
  if (!(await credentialFileExists(path))) {
    loadedFromDisk = true
    cachedCredential = null
    return null
  }
  try {
    await hardenCredentialFile(path)
    const raw = await readFile(path)
    if (raw.length === 0) {
      loadedFromDisk = true
      cachedCredential = null
      return null
    }
    const secretStore = getSecretStore()
    if (!secretStore.isEncryptionAvailable()) {
      loadedFromDisk = true
      cachedCredential = null
      return null
    }
    const decoded = secretStore.decryptString(raw)
    cachedCredential = decoded ? parseEnvelope(decoded) : null
    loadedFromDisk = true
    return cachedCredential
  } catch {
    loadedFromDisk = true
    cachedCredential = null
    return null
  }
}

export async function saveAzureDevOpsCredential(
  input: Partial<AzureDevOpsStoredCredential>
): Promise<AzureDevOpsStoredCredential> {
  const secretStore = getSecretStore()
  if (!secretStore.isEncryptionAvailable()) {
    throw new Error(
      'OS credential encryption is unavailable; refusing to store Azure DevOps credentials in plaintext.'
    )
  }
  const normalized: AzureDevOpsStoredCredential = {
    pat: trimOptional(input.pat),
    accessToken: trimOptional(input.accessToken),
    apiBaseUrl: trimOptional(input.apiBaseUrl),
    username: trimOptional(input.username)
  }
  const path = getAzureDevOpsCredentialPath()
  const payload = JSON.stringify(normalized)
  const data = secretStore.encryptString(payload)
  await inCredentialFileOrder(path, async () => {
    await stageCredentialFile(path, data, {
      durable: true,
      createDirectory: true
    })
  })
  await hardenCredentialFile(path)
  cachedCredential = normalized
  loadedFromDisk = true
  return normalized
}

export async function clearAzureDevOpsCredential(): Promise<void> {
  const path = getAzureDevOpsCredentialPath()
  await inCredentialFileOrder(path, async () => {
    try {
      await unlink(path)
    } catch {
      // Ignore missing credential file.
    }
  })
  cachedCredential = null
  loadedFromDisk = true
}
