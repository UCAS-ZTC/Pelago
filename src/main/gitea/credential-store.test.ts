import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getSecretStore, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  _setGiteaCredentialPathForTest,
  clearGiteaCredential,
  ensureGiteaCredentialLoaded,
  saveGiteaCredential
} from './credential-store'
import { getGiteaAuthConfig, giteaAuthHeadersForBaseUrl, setGiteaApiBaseUrlResolver } from './auth-config'
import { isGiteaReviewCreationAuthenticated } from './pull-request-creation'

describe('Gitea credential store & PELAGO_/ORCA_ env precedence (Item 6)', () => {
  let tempDir: string
  let credFile: string

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'pelago-gitea-cred-'))
    credFile = join(tempDir, 'gitea-credential.enc')
    _setGiteaCredentialPathForTest(credFile)
    setGiteaApiBaseUrlResolver(null)
  })

  afterEach(async () => {
    _setGiteaCredentialPathForTest(null)
    setGiteaApiBaseUrlResolver(null)
    vi.unstubAllEnvs()
    await rm(tempDir, { recursive: true, force: true })
  })

  it('persists encrypted local Gitea credentials, reloads across restarts, and scopes auth headers to the saved origin', async () => {
    vi.stubEnv('PELAGO_GITEA_TOKEN', '')
    vi.stubEnv('ORCA_GITEA_TOKEN', '')
    vi.stubEnv('PELAGO_GITEA_API_BASE_URL', '')
    vi.stubEnv('ORCA_GITEA_API_BASE_URL', '')

    expect(isGiteaReviewCreationAuthenticated()).toBe(false)

    await saveGiteaCredential({
      token: 'example-gitea-placeholder',
      apiBaseUrl: 'https://gitea.example'
    })
    expect(getGiteaAuthConfig()).toEqual({
      token: 'example-gitea-placeholder',
      apiBaseUrl: 'https://gitea.example/api/v1'
    })
    expect(giteaAuthHeadersForBaseUrl('https://gitea.example/api/v1')).toEqual({
      Authorization: 'token example-gitea-placeholder'
    })
    expect(giteaAuthHeadersForBaseUrl('https://untrusted.example/api/v1')).toEqual({})
    expect(isGiteaReviewCreationAuthenticated()).toBe(true)

    // Simulate process restart: clear memory cache and reload from disk.
    _setGiteaCredentialPathForTest(credFile)
    const reloaded = await ensureGiteaCredentialLoaded()
    expect(reloaded?.token).toBe('example-gitea-placeholder')
    expect(getGiteaAuthConfig().token).toBe('example-gitea-placeholder')

    await clearGiteaCredential()
    expect(getGiteaAuthConfig().token).toBeNull()
    expect(isGiteaReviewCreationAuthenticated()).toBe(false)
  })

  it('prefers PELAGO_GITEA_* over ORCA_GITEA_* over stored credentials', async () => {
    await saveGiteaCredential({
      token: 'stored-gitea-placeholder',
      apiBaseUrl: 'https://stored.gitea.example'
    })

    vi.stubEnv('ORCA_GITEA_TOKEN', 'legacy-gitea-placeholder')
    expect(getGiteaAuthConfig().token).toBe('legacy-gitea-placeholder')

    vi.stubEnv('PELAGO_GITEA_TOKEN', 'pelago-gitea-placeholder')
    expect(getGiteaAuthConfig().token).toBe('pelago-gitea-placeholder')
  })

  it('fails closed when OS encryption is unavailable and rejects plaintext/corrupt ciphertext on read', async () => {
    const originalStore = getSecretStore()
    try {
      await writeFile(credFile, JSON.stringify({ token: 'plaintext-tampered-token' }), 'utf8')
      _setGiteaCredentialPathForTest(credFile)
      setSecretStore({
        ...originalStore,
        isEncryptionAvailable: () => true,
        decryptString: () => {
          throw new Error('bad ciphertext')
        }
      })
      expect(await ensureGiteaCredentialLoaded()).toBeNull()

      setSecretStore({
        ...originalStore,
        isEncryptionAvailable: () => false
      })
      await expect(saveGiteaCredential({ token: 'must-not-write-plaintext' })).rejects.toThrow(
        /encryption is unavailable/i
      )
      _setGiteaCredentialPathForTest(credFile)
      expect(await ensureGiteaCredentialLoaded()).toBeNull()
    } finally {
      setSecretStore(originalStore)
    }
  })
})
