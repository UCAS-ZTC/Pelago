import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getSecretStore, setSecretStore } from '../../shared/secure-storage/secret-store'
import {
  _setAzureDevOpsCredentialPathForTest,
  clearAzureDevOpsCredential,
  ensureAzureDevOpsCredentialLoaded,
  saveAzureDevOpsCredential
} from './credential-store'
import {
  azureDevOpsAuthHeadersForBaseUrl,
  getAzureDevOpsAuthConfig
} from './azure-devops-api-request'
import { isAzureDevOpsReviewCreationAuthenticated } from './pull-request-creation'

describe('Azure DevOps credential store & PELAGO_/ORCA_ env precedence (Item 6)', () => {
  let tempDir: string
  let credFile: string

  beforeEach(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'pelago-ado-cred-'))
    credFile = join(tempDir, 'azure-devops-credential.enc')
    _setAzureDevOpsCredentialPathForTest(credFile)
  })

  afterEach(async () => {
    _setAzureDevOpsCredentialPathForTest(null)
    vi.unstubAllEnvs()
    await rm(tempDir, { recursive: true, force: true })
  })

  it('persists encrypted local credentials, reloads them across resets, and clears cleanly', async () => {
    vi.stubEnv('PELAGO_AZURE_DEVOPS_TOKEN', '')
    vi.stubEnv('PELAGO_AZURE_DEVOPS_PAT', '')
    vi.stubEnv('ORCA_AZURE_DEVOPS_TOKEN', '')
    vi.stubEnv('ORCA_AZURE_DEVOPS_PAT', '')
    vi.stubEnv('PELAGO_AZURE_DEVOPS_ACCESS_TOKEN', '')
    vi.stubEnv('ORCA_AZURE_DEVOPS_ACCESS_TOKEN', '')
    vi.stubEnv('PELAGO_AZURE_DEVOPS_API_BASE_URL', '')
    vi.stubEnv('ORCA_AZURE_DEVOPS_API_BASE_URL', '')

    expect(isAzureDevOpsReviewCreationAuthenticated()).toBe(false)

    await saveAzureDevOpsCredential({
      pat: 'example-placeholder-pat',
      apiBaseUrl: 'https://dev.azure.com/example-org/example-proj',
      username: 'alice'
    })
    expect(getAzureDevOpsAuthConfig()).toEqual({
      pat: 'example-placeholder-pat',
      accessToken: null,
      apiBaseUrl: 'https://dev.azure.com/example-org/example-proj',
      username: 'alice'
    })
    expect(isAzureDevOpsReviewCreationAuthenticated()).toBe(true)

    // Simulate process restart: clear memory cache and reload from disk.
    _setAzureDevOpsCredentialPathForTest(credFile)
    const reloaded = await ensureAzureDevOpsCredentialLoaded()
    expect(reloaded?.pat).toBe('example-placeholder-pat')
    expect(getAzureDevOpsAuthConfig().apiBaseUrl).toBe(
      'https://dev.azure.com/example-org/example-proj'
    )

    await clearAzureDevOpsCredential()
    expect(getAzureDevOpsAuthConfig().pat).toBeNull()
    expect(isAzureDevOpsReviewCreationAuthenticated()).toBe(false)
  })

  it('prefers PELAGO_AZURE_DEVOPS_* over ORCA_AZURE_DEVOPS_* over stored credentials', async () => {
    await saveAzureDevOpsCredential({ pat: 'stored-placeholder-pat' })

    vi.stubEnv('ORCA_AZURE_DEVOPS_TOKEN', 'legacy-env-placeholder')
    expect(getAzureDevOpsAuthConfig().pat).toBe('legacy-env-placeholder')

    vi.stubEnv('PELAGO_AZURE_DEVOPS_TOKEN', 'pelago-env-placeholder')
    expect(getAzureDevOpsAuthConfig().pat).toBe('pelago-env-placeholder')
  })

  it('enforces strict origin binding for Azure DevOps Authorization headers', () => {
    const cloudConfig = {
      apiBaseUrl: null,
      pat: 'secret-pat',
      accessToken: null,
      username: 'alice'
    }
    // Official HTTPS Azure DevOps cloud hosts allowed when apiBaseUrl is unset
    expect(
      azureDevOpsAuthHeadersForBaseUrl('https://dev.azure.com/org/proj', cloudConfig).Authorization
    ).toMatch(/^Basic /)
    expect(
      azureDevOpsAuthHeadersForBaseUrl('https://acme.visualstudio.com/proj', cloudConfig)
        .Authorization
    ).toMatch(/^Basic /)
    // Arbitrary self-hosted or plaintext HTTP hosts NEVER receive PAT without matching configured apiBaseUrl
    expect(
      azureDevOpsAuthHeadersForBaseUrl('https://attacker.example/tfs/_git/app', cloudConfig)
    ).toEqual({})
    expect(azureDevOpsAuthHeadersForBaseUrl('http://dev.azure.com/org/proj', cloudConfig)).toEqual(
      {}
    )

    // Configured apiBaseUrl strictly pins Authorization to that exact origin
    const selfHostedConfig = {
      apiBaseUrl: 'https://tfs.internal.example/DefaultCollection',
      pat: null,
      accessToken: 'bearer-tok',
      username: null
    }
    expect(
      azureDevOpsAuthHeadersForBaseUrl(
        'https://tfs.internal.example/DefaultCollection/proj',
        selfHostedConfig
      )
    ).toEqual({ Authorization: 'Bearer bearer-tok' })
    expect(
      azureDevOpsAuthHeadersForBaseUrl('https://attacker.example/tfs/_git/app', selfHostedConfig)
    ).toEqual({})
    expect(
      azureDevOpsAuthHeadersForBaseUrl('https://dev.azure.com/org/proj', selfHostedConfig)
    ).toEqual({})
  })

  it('fails closed when OS encryption is unavailable and rejects plaintext/corrupt ciphertext on read', async () => {
    const originalStore = getSecretStore()
    try {
      // Plaintext file on disk must NOT be accepted when encryption is available (decrypt fails -> returns null)
      await writeFile(credFile, JSON.stringify({ pat: 'plaintext-tampered-pat' }), 'utf8')
      _setAzureDevOpsCredentialPathForTest(credFile)
      setSecretStore({
        ...originalStore,
        isEncryptionAvailable: () => true,
        decryptString: () => {
          throw new Error('bad ciphertext')
        }
      })
      expect(await ensureAzureDevOpsCredentialLoaded()).toBeNull()

      // Unavailable encryption refuses to save plaintext to disk and refuses to read
      setSecretStore({
        ...originalStore,
        isEncryptionAvailable: () => false
      })
      await expect(saveAzureDevOpsCredential({ pat: 'must-not-write-plaintext' })).rejects.toThrow(
        /encryption is unavailable/i
      )
      _setAzureDevOpsCredentialPathForTest(credFile)
      expect(await ensureAzureDevOpsCredentialLoaded()).toBeNull()
    } finally {
      setSecretStore(originalStore)
    }
  })
})
