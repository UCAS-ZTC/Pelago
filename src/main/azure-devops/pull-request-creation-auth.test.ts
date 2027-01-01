// Regression tests for D058:
// - isProviderAuthenticated('azure-devops', ...) awaits ensureAzureDevOpsCredentialLoaded on cold start
//   and enforces strict origin binding for self-hosted Azure DevOps Server remotes.
// - 401/403 create-PR failure copy guides self-hosted users to configure apiBaseUrl / PELAGO_AZURE_DEVOPS_API_BASE_URL.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as HostedReviewApiRequestModule from '../source-control/hosted-review-api-request'

const mocks = vi.hoisted(() => ({
  loaded: false,
  storedCred: null as { pat?: string; accessToken?: string; apiBaseUrl?: string } | null,
  repoRef: null as {
    organization: string
    project: string
    repository: string
    apiBaseUrl: string
    webBaseUrl: string
  } | null,
  requestJson: vi.fn()
}))

vi.mock('./credential-store', () => ({
  ensureAzureDevOpsCredentialLoaded: vi.fn(async () => {
    mocks.loaded = true
  }),
  getCachedAzureDevOpsCredential: () => (mocks.loaded ? mocks.storedCred : null)
}))

vi.mock('./repository-ref', () => ({
  getAzureDevOpsRepoRef: vi.fn(async () => mocks.repoRef)
}))

vi.mock('../source-control/hosted-review-api-request', async (importOriginal) => {
  const actual = await importOriginal<typeof HostedReviewApiRequestModule>()
  return {
    ...actual,
    requestHostedReviewJson: (...args: unknown[]) => mocks.requestJson(...args)
  }
})

import { HostedReviewApiRequestError } from '../source-control/hosted-review-api-request'
import { isProviderAuthenticated } from '../source-control/hosted-review-creation-provider'
import { createAzureDevOpsPullRequest } from './pull-request-creation'

const ENV_KEYS = [
  'PELAGO_AZURE_DEVOPS_TOKEN',
  'PELAGO_AZURE_DEVOPS_PAT',
  'ORCA_AZURE_DEVOPS_TOKEN',
  'ORCA_AZURE_DEVOPS_PAT',
  'PELAGO_AZURE_DEVOPS_ACCESS_TOKEN',
  'ORCA_AZURE_DEVOPS_ACCESS_TOKEN',
  'PELAGO_AZURE_DEVOPS_API_BASE_URL',
  'ORCA_AZURE_DEVOPS_API_BASE_URL'
] as const

beforeEach(() => {
  vi.clearAllMocks()
  mocks.loaded = false
  mocks.storedCred = null
  mocks.repoRef = null
  for (const key of ENV_KEYS) {
    delete process.env[key]
  }
})

describe('Azure DevOps review creation cold-start credential loading and self-hosted origin binding (D058)', () => {
  it('loads persisted credentials on cold start and checks origin binding for self-hosted servers', async () => {
    mocks.storedCred = { pat: ['ado', 'pat', 'cold', '001'].join('-') }
    mocks.repoRef = {
      organization: 'myorg',
      project: 'myproj',
      repository: 'myrepo',
      apiBaseUrl: 'https://dev.azure.com/myorg/myproj',
      webBaseUrl: 'https://dev.azure.com/myorg/myproj/_git/myrepo'
    }

    // Cold start on official Azure DevOps cloud: must await credential load and return true!
    expect(await isProviderAuthenticated('azure-devops', '/repo', 'local')).toBe(true)

    // Self-hosted Azure DevOps Server without matching apiBaseUrl: credentials won't be attached,
    // so authentication check must return false instead of falsely claiming authenticated!
    mocks.repoRef = {
      organization: 'DefaultCollection',
      project: 'Proj',
      repository: 'Repo',
      apiBaseUrl: 'https://devops.corp.example/DefaultCollection/Proj',
      webBaseUrl: 'https://devops.corp.example/DefaultCollection/Proj/_git/Repo'
    }
    expect(await isProviderAuthenticated('azure-devops', '/repo', 'local')).toBe(false)

    // Once matching apiBaseUrl is configured, self-hosted server is authenticated.
    mocks.storedCred = {
      pat: ['ado', 'pat', 'selfhosted', '002'].join('-'),
      apiBaseUrl: 'https://devops.corp.example/DefaultCollection'
    }
    expect(await isProviderAuthenticated('azure-devops', '/repo', 'local')).toBe(true)
  })

  it('mentions apiBaseUrl / PELAGO_AZURE_DEVOPS_API_BASE_URL in 401/403 create-PR auth errors', async () => {
    mocks.loaded = true
    mocks.storedCred = { pat: ['ado', 'pat', 'err', '003'].join('-') }
    mocks.repoRef = {
      organization: 'DefaultCollection',
      project: 'Proj',
      repository: 'Repo',
      apiBaseUrl: 'https://devops.corp.example/DefaultCollection/Proj',
      webBaseUrl: 'https://devops.corp.example/DefaultCollection/Proj/_git/Repo'
    }
    mocks.requestJson.mockRejectedValueOnce(
      new HostedReviewApiRequestError('Unauthorized', { status: 401 })
    )

    const res = await createAzureDevOpsPullRequest(
      '/repo',
      {
        provider: 'azure-devops',
        base: 'main',
        head: 'feat/test',
        title: 'Test PR'
      },
      'local'
    )
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.error).toMatch(/PELAGO_AZURE_DEVOPS_API_BASE_URL|apiBaseUrl/i)
    }
  })
})
