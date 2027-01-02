// Encrypted local credential store for Gitea personal access tokens under ~/.pelago/gitea-credential.enc.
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

export type GiteaStoredCredential = {
  token: string | null
  apiBaseUrl: string | null
}

let cachedCredential: GiteaStoredCredential | null = null
let loadedFromDisk = false
let customSecretPathOverride: string | null = null

export function getGiteaCredentialPath(): string {
  return customSecretPathOverride ?? join(pelagoHomeFolder(), 'gitea-credential.enc')
}

/** @internal - exposed for tests only */
export function _setGiteaCredentialPathForTest(path: string | null): void {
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

function parseEnvelope(rawText: string): GiteaStoredCredential | null {
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const rec = parsed as Record<string, unknown>
    const credential: GiteaStoredCredential = {
      token: trimOptional(rec.token),
      apiBaseUrl: trimOptional(rec.apiBaseUrl)
    }
    return credential.token || credential.apiBaseUrl ? credential : null
  } catch {
    return null
  }
}

export function getCachedGiteaCredential(): GiteaStoredCredential | null {
  return cachedCredential
}

export async function ensureGiteaCredentialLoaded(): Promise<GiteaStoredCredential | null> {
  if (loadedFromDisk) {
    return cachedCredential
  }
  const path = getGiteaCredentialPath()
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

export async function saveGiteaCredential(
  input: Partial<GiteaStoredCredential>
): Promise<GiteaStoredCredential> {
  const secretStore = getSecretStore()
  if (!secretStore.isEncryptionAvailable()) {
    throw new Error(
      'OS credential encryption is unavailable; refusing to store Gitea credentials in plaintext.'
    )
  }
  const normalized: GiteaStoredCredential = {
    token: trimOptional(input.token),
    apiBaseUrl: trimOptional(input.apiBaseUrl)
  }
  const path = getGiteaCredentialPath()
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

export async function clearGiteaCredential(): Promise<void> {
  const path = getGiteaCredentialPath()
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
